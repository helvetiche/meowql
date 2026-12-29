use std::time::Instant;

use meowql_runtime::RuntimeManager;

#[tokio::main]
async fn main() {
    let data_dir = std::path::PathBuf::from(std::env::var("LOCALAPPDATA").unwrap())
        .join("com.njdelponso.meowql");
    let manager = RuntimeManager::new(&data_dir).unwrap();
    let overview = manager.overview().await;
    let instance = &overview.instances[0];

    let first = Instant::now();
    manager.query(&instance.id, "SELECT 1 AS one;").await.unwrap();
    println!("first query (cold): {:?}", first.elapsed());

    let started = Instant::now();
    for _ in 0..30 {
        manager.query(&instance.id, "SELECT 1 AS one;").await.unwrap();
    }
    let elapsed = started.elapsed();
    println!("30 pooled queries: {:?} total, {:?} avg", elapsed, elapsed / 30);

    let started = Instant::now();
    let big = manager
        .query(
            &instance.id,
            "SELECT g, repeat('x', 100) AS pad FROM generate_series(1, 100000) AS g;",
        )
        .await
        .unwrap();
    let set = &big.results[0];
    println!(
        "capped query: {:?}, rows={}, row_count={}, truncated={}",
        started.elapsed(),
        set.rows.len(),
        set.row_count,
        set.truncated
    );

    let after = Instant::now();
    let again = manager.query(&instance.id, "SELECT 2 AS two;").await.unwrap();
    println!(
        "query after truncation: {:?}, value={:?}",
        after.elapsed(),
        again.results[0].rows[0][0]
    );

    let multi = manager.query(&instance.id, "SELECT 1; SELECT 2 AS two;").await.unwrap();
    println!(
        "multi: sets={}, second={:?}, truncated={:?}",
        multi.results.len(),
        multi.results[1].rows[0][0],
        multi.results.iter().map(|s| s.truncated).collect::<Vec<_>>()
    );

    let err = manager.query(&instance.id, "SELECT * FROM nope_missing;").await.unwrap_err();
    println!("expected error: {err}");
    let recovered = manager.query(&instance.id, "SELECT 3 AS three;").await.unwrap();
    println!("query after error: {:?}", recovered.results[0].rows[0][0]);
}
