use std::time::{Duration, Instant};

use futures_util::StreamExt;
use tokio::task::JoinHandle;
use tokio_postgres::{Client, NoTls, SimpleQueryMessage};

use crate::engines::{ConnectionInfo, HealthReport, QueryResult, ResultSet};
use crate::error::{Result, RuntimeError};

const HEALTH_TIMEOUT: Duration = Duration::from_secs(2);
pub const QUERY_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

/// Upper bounds for one query response so a huge SELECT cannot exhaust app memory.
pub const MAX_RESULT_ROWS: usize = 5_000;
pub const MAX_RESULT_BYTES: usize = 8 * 1024 * 1024;
const ROW_OVERHEAD: usize = 24;
const CELL_OVERHEAD: usize = std::mem::size_of::<Option<String>>();

fn format_pg_error(err: &tokio_postgres::Error) -> String {
    if let Some(db) = err.as_db_error() {
        let mut message = db.message().to_string();
        if let Some(detail) = db.detail() {
            message.push_str(&format!("\nDETAIL: {detail}"));
        }
        if let Some(hint) = db.hint() {
            message.push_str(&format!("\nHINT: {hint}"));
        }
        return message;
    }
    err.to_string()
}

/// A live PostgreSQL connection plus the task driving its socket. Dropping the session aborts
/// that task, which immediately closes the socket and cancels any unfinished server query.
pub struct Session {
    pub client: Client,
    driver: JoinHandle<()>,
}

impl Session {
    pub fn is_closed(&self) -> bool {
        self.client.is_closed()
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.driver.abort();
    }
}

pub async fn connect_session(conn: &ConnectionInfo, timeout: Duration) -> Result<Session> {
    let mut config = tokio_postgres::Config::new();
    config
        .host(&conn.host)
        .port(conn.port)
        .user(&conn.username)
        .password(&conn.password)
        .dbname(&conn.database)
        .application_name("meowql")
        .connect_timeout(timeout);
    let connecting = tokio::time::timeout(timeout, config.connect(NoTls))
        .await
        .map_err(|_| RuntimeError::Database("timed out connecting to the server".into()))?;
    let (client, connection) = connecting.map_err(|err| RuntimeError::Database(format_pg_error(&err)))?;
    // The connection object drives the socket; aborting the task when the session drops ends it.
    let driver = tokio::spawn(async move {
        let _ = connection.await;
    });
    Ok(Session { client, driver })
}

/// Cheap readiness probe used while a starting server warms up.
pub async fn ping(conn: &ConnectionInfo, timeout: Duration) -> bool {
    let Ok(session) = connect_session(conn, timeout).await else {
        return false;
    };
    matches!(
        tokio::time::timeout(timeout, session.client.simple_query("SELECT 1")).await,
        Ok(Ok(_))
    )
}

pub async fn health(conn: &ConnectionInfo) -> HealthReport {
    let check = async {
        let session = connect_session(conn, HEALTH_TIMEOUT).await?;
        let messages = tokio::time::timeout(
            HEALTH_TIMEOUT,
            session.client.simple_query("SELECT version()"),
        )
        .await
        .map_err(|_| RuntimeError::Database("server did not answer in time".into()))?
        .map_err(|err| RuntimeError::Database(format_pg_error(&err)))?;
        let version = messages.iter().find_map(|message| match message {
            SimpleQueryMessage::Row(row) => row.get(0).map(str::to_owned),
            _ => None,
        });
        Ok::<_, RuntimeError>(version)
    };
    match check.await {
        Ok(version) => HealthReport {
            healthy: true,
            version,
            detail: None,
        },
        Err(err) => HealthReport {
            healthy: false,
            version: None,
            detail: Some(err.to_string()),
        },
    }
}

fn estimated_row_bytes(row: &tokio_postgres::SimpleQueryRow) -> usize {
    let mut bytes = ROW_OVERHEAD.saturating_add(row.len().saturating_mul(CELL_OVERHEAD));
    for index in 0..row.len() {
        if let Some(value) = row.get(index) {
            bytes = bytes.saturating_add(value.len());
        }
    }
    bytes
}

/// Accumulates streamed results under one row and byte budget for the whole query.
struct Collector {
    results: Vec<ResultSet>,
    current: Option<ResultSet>,
    rows_used: usize,
    bytes_used: usize,
    row_limit: usize,
    byte_limit: usize,
}

impl Collector {
    fn new(row_limit: usize, byte_limit: usize) -> Self {
        Self {
            results: Vec::new(),
            current: None,
            rows_used: 0,
            bytes_used: 0,
            row_limit,
            byte_limit,
        }
    }

    fn start_set(&mut self, columns: Vec<String>) {
        self.finish_unfinished();
        self.current = Some(ResultSet {
            columns,
            rows: Vec::new(),
            row_count: 0,
            truncated: false,
        });
    }

    fn finish_unfinished(&mut self) {
        if let Some(mut set) = self.current.take() {
            set.row_count = set.rows.len() as u64;
            self.results.push(set);
        }
    }

    fn can_fit(&self, row_bytes: usize) -> bool {
        self.rows_used < self.row_limit
            && self.bytes_used.saturating_add(row_bytes) <= self.byte_limit
    }

    fn add_row(&mut self, row_bytes: usize, row: Vec<Option<String>>) {
        if let Some(set) = self.current.as_mut() {
            set.rows.push(row);
            self.rows_used += 1;
            self.bytes_used = self.bytes_used.saturating_add(row_bytes);
        }
    }

    fn mark_truncated(&mut self) {
        if let Some(set) = self.current.as_mut() {
            set.truncated = true;
        }
    }

    fn command_complete(&mut self, count: u64) {
        if let Some(mut set) = self.current.take() {
            set.row_count = if set.columns.is_empty() {
                count
            } else {
                set.rows.len() as u64
            };
            self.results.push(set);
        } else {
            // Statements like INSERT/UPDATE/CREATE return only an affected count.
            self.results.push(ResultSet {
                columns: Vec::new(),
                rows: Vec::new(),
                row_count: count,
                truncated: false,
            });
        }
    }

    fn finish(mut self) -> Vec<ResultSet> {
        self.finish_unfinished();
        self.results
    }
}

/// Runs a statement on an existing connection and streams its results, stopping at the row or
/// byte cap. Callers must discard the session when any returned set is truncated, because the
/// stream was dropped before the server finished the batch.
pub async fn query_on(client: &Client, statement: &str) -> Result<QueryResult> {
    if statement.trim().is_empty() {
        return Err(RuntimeError::InvalidInput("SQL is empty".into()));
    }

    let started = Instant::now();
    let mut stream = client
        .simple_query_raw(statement)
        .await
        .map_err(|err| RuntimeError::Database(format_pg_error(&err)))?;
    tokio::pin!(stream);
    let mut collector = Collector::new(MAX_RESULT_ROWS, MAX_RESULT_BYTES);
    while let Some(message) = stream.next().await {
        let message = message.map_err(|err| RuntimeError::Database(format_pg_error(&err)))?;
        match message {
            SimpleQueryMessage::RowDescription(columns) => {
                collector.start_set(columns.iter().map(|column| column.name().to_string()).collect());
            }
            SimpleQueryMessage::Row(row) => {
                if collector.current.is_none() {
                    collector.start_set(
                        row.columns().iter().map(|column| column.name().to_string()).collect(),
                    );
                }
                let row_bytes = estimated_row_bytes(&row);
                if !collector.can_fit(row_bytes) {
                    collector.mark_truncated();
                    // Dropping the stream and session cancels the rest of the server query.
                    break;
                }
                let values = (0..row.len())
                    .map(|index| row.get(index).map(str::to_owned))
                    .collect();
                collector.add_row(row_bytes, values);
            }
            SimpleQueryMessage::CommandComplete(count) => collector.command_complete(count),
            // `SimpleQueryMessage` is non_exhaustive; future variants are not results.
            _ => {}
        }
    }
    Ok(QueryResult {
        results: collector.finish(),
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(values: &[&str]) -> Vec<Option<String>> {
        values.iter().map(|value| Some((*value).to_string())).collect()
    }

    #[test]
    fn collector_caps_rows_and_marks_the_set_truncated() {
        let mut collector = Collector::new(2, usize::MAX);
        collector.start_set(vec!["n".into()]);
        for value in ["1", "2"] {
            assert!(collector.can_fit(100));
            collector.add_row(100, row(&[value]));
        }
        assert!(!collector.can_fit(1), "third row exceeds the row cap");
        collector.mark_truncated();
        let sets = collector.finish();
        assert_eq!(sets.len(), 1);
        assert_eq!(sets[0].rows.len(), 2);
        assert_eq!(sets[0].row_count, 2);
        assert!(sets[0].truncated);
    }

    #[test]
    fn collector_caps_bytes_and_keeps_affected_counts() {
        let mut collector = Collector::new(100, 150);
        collector.start_set(vec!["v".into()]);
        assert!(collector.can_fit(100));
        collector.add_row(100, row(&["a"]));
        assert!(!collector.can_fit(51), "second row exceeds the byte cap");
        collector.mark_truncated();
        collector.command_complete(42);
        collector.command_complete(7);
        let sets = collector.finish();
        assert_eq!(sets.len(), 2);
        assert!(sets[0].truncated);
        assert_eq!(sets[0].rows.len(), 1);
        assert_eq!(sets[1].row_count, 7);
        assert!(!sets[1].truncated);
    }

    #[test]
    fn collector_keeps_multiple_result_sets_in_order() {
        let mut collector = Collector::new(10, usize::MAX);
        collector.start_set(vec!["a".into()]);
        collector.add_row(10, row(&["1"]));
        collector.command_complete(0);
        collector.start_set(vec!["b".into()]);
        collector.add_row(10, row(&["2"]));
        collector.command_complete(0);
        let sets = collector.finish();
        assert_eq!(sets.len(), 2);
        assert_eq!(sets[0].rows, vec![row(&["1"])]);
        assert_eq!(sets[1].columns, vec!["b"]);
        assert_eq!(sets[1].rows, vec![row(&["2"])]);
        assert!(sets.iter().all(|set| !set.truncated));
    }
}
