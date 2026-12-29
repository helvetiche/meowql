use std::time::Instant;

#[tokio::main]
async fn main() {
    let data_dir = std::path::PathBuf::from(std::env::var("LOCALAPPDATA").unwrap())
        .join("com.njdelponso.meowql");
    let raw = std::fs::read_to_string(data_dir.join("instances.json")).unwrap();
    let store: serde_json::Value = serde_json::from_str(&raw).unwrap();
    let rec = &store["instances"][0];
    let mut config = tokio_postgres::Config::new();
    config
        .host("127.0.0.1")
        .port(rec["port"].as_u64().unwrap() as u16)
        .user(rec["username"].as_str().unwrap())
        .password(rec["password"].as_str().unwrap())
        .dbname(rec["database"].as_str().unwrap())
        .application_name("meowql");
    let started = Instant::now();
    let (client, connection) = config.connect(tokio_postgres::NoTls).await.unwrap();
    println!("connect: {:?}", started.elapsed());
    tokio::spawn(async move {
        let _ = connection.await;
    });
    let started = Instant::now();
    for _ in 0..30 {
        client.simple_query("SELECT 1 AS one;").await.unwrap();
    }
    let elapsed = started.elapsed();
    println!("30 reused-connection queries: {:?} total, {:?} avg", elapsed, elapsed / 30);
}
