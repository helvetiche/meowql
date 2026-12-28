use serde::Serialize;
use tokio::sync::broadcast;

/// Lifecycle stage reported while an engine operation runs. Serialized as snake_case.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Downloading,
    Verifying,
    Extracting,
    Initializing,
    Configuring,
    Starting,
    Stopping,
    Removing,
    Removed,
    Ready,
    Stopped,
}

#[derive(Debug, Clone, Serialize)]
pub struct RuntimeEvent {
    pub engine: String,
    pub instance_id: Option<String>,
    pub stage: Stage,
    pub message: String,
    pub percent: Option<f64>,
    pub bytes_done: Option<u64>,
    pub bytes_total: Option<u64>,
}

#[derive(Clone)]
pub struct EventBus {
    tx: broadcast::Sender<RuntimeEvent>,
}

impl EventBus {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(512);
        Self { tx }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<RuntimeEvent> {
        self.tx.subscribe()
    }

    pub fn send(&self, event: RuntimeEvent) {
        // Having no subscribers (e.g. during shutdown) is not an error.
        let _ = self.tx.send(event);
    }
}

impl Default for EventBus {
    fn default() -> Self {
        Self::new()
    }
}

/// Cheap cloneable handle engines use to report progress for one operation.
#[derive(Clone)]
pub struct Progress {
    bus: EventBus,
    engine: String,
    instance_id: Option<String>,
}

impl Progress {
    pub fn new(bus: EventBus, engine: impl Into<String>, instance_id: Option<&str>) -> Self {
        Self {
            bus,
            engine: engine.into(),
            instance_id: instance_id.map(str::to_owned),
        }
    }

    pub fn stage(&self, stage: Stage, message: impl Into<String>, percent: Option<f64>) {
        self.bus.send(RuntimeEvent {
            engine: self.engine.clone(),
            instance_id: self.instance_id.clone(),
            stage,
            message: message.into(),
            percent,
            bytes_done: None,
            bytes_total: None,
        });
    }

    pub fn transfer(
        &self,
        stage: Stage,
        message: impl Into<String>,
        done: u64,
        total: Option<u64>,
    ) {
        let percent = total
            .filter(|total| *total > 0)
            .map(|total| (done as f64 / total as f64 * 100.0).min(100.0));
        self.bus.send(RuntimeEvent {
            engine: self.engine.clone(),
            instance_id: self.instance_id.clone(),
            stage,
            message: message.into(),
            percent,
            bytes_done: Some(done),
            bytes_total: total,
        });
    }
}
