use std::time::{Duration, Instant};

use tokio_postgres::{Client, NoTls, SimpleQueryMessage};

use crate::engines::{ConnectionInfo, HealthReport, QueryResult, ResultSet};
use crate::error::{Result, RuntimeError};

const HEALTH_TIMEOUT: Duration = Duration::from_secs(2);
const QUERY_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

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

async fn connect(conn: &ConnectionInfo, timeout: Duration) -> Result<Client> {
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
    // The connection object drives the socket; the task ends when the client is dropped.
    tokio::spawn(async move {
        let _ = connection.await;
    });
    Ok(client)
}

/// Cheap readiness probe used while a starting server warms up.
pub async fn ping(conn: &ConnectionInfo, timeout: Duration) -> bool {
    let Ok(client) = connect(conn, timeout).await else {
        return false;
    };
    matches!(
        tokio::time::timeout(timeout, client.simple_query("SELECT 1")).await,
        Ok(Ok(_))
    )
}

pub async fn health(conn: &ConnectionInfo) -> HealthReport {
    let check = async {
        let client = connect(conn, HEALTH_TIMEOUT).await?;
        let messages = tokio::time::timeout(HEALTH_TIMEOUT, client.simple_query("SELECT version()"))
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

pub async fn query(conn: &ConnectionInfo, statement: &str) -> Result<QueryResult> {
    if statement.trim().is_empty() {
        return Err(RuntimeError::InvalidInput("SQL is empty".into()));
    }
    let client = connect(conn, QUERY_CONNECT_TIMEOUT).await?;

    let started = Instant::now();
    let messages = client
        .simple_query(statement)
        .await
        .map_err(|err| RuntimeError::Database(format_pg_error(&err)))?;
    let elapsed_ms = started.elapsed().as_millis() as u64;

    let mut results: Vec<ResultSet> = Vec::new();
    let mut current: Option<ResultSet> = None;

    for message in messages {
        match message {
            SimpleQueryMessage::RowDescription(columns) => {
                if let Some(finished) = current.take() {
                    results.push(finished);
                }
                current = Some(ResultSet {
                    columns: columns.iter().map(|column| column.name().to_string()).collect(),
                    rows: Vec::new(),
                    row_count: 0,
                });
            }
            SimpleQueryMessage::Row(row) => {
                let set = current.get_or_insert_with(|| ResultSet {
                    columns: row
                        .columns()
                        .iter()
                        .map(|column| column.name().to_string())
                        .collect(),
                    rows: Vec::new(),
                    row_count: 0,
                });
                set.rows
                    .push((0..row.len()).map(|index| row.get(index).map(str::to_owned)).collect());
            }
            SimpleQueryMessage::CommandComplete(count) => {
                if let Some(mut set) = current.take() {
                    set.row_count = if set.columns.is_empty() {
                        count
                    } else {
                        set.rows.len() as u64
                    };
                    results.push(set);
                } else {
                    // Statements like INSERT/UPDATE/CREATE return only an affected count.
                    results.push(ResultSet {
                        columns: Vec::new(),
                        rows: Vec::new(),
                        row_count: count,
                    });
                }
            }
            // `SimpleQueryMessage` is non_exhaustive; future variants are not results.
            _ => {}
        }
    }
    if let Some(mut unfinished) = current.take() {
        unfinished.row_count = unfinished.rows.len() as u64;
        results.push(unfinished);
    }

    Ok(QueryResult { results, elapsed_ms })
}
