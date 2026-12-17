//! Pulse discovery and diagnostic requests under the shared Nexo data directory.
use std::{fs, path::PathBuf, thread, time::Duration};

pub fn iniciar(port: u16, mostrar: impl Fn() + Send + 'static) -> std::io::Result<()> {
    let Some(temas) = crate::temas::temas_dir() else { return Ok(()) };
    let datos = temas.parent().expect("themes lives under datos");
    let pid = std::process::id();
    let solicitud = datos.join(format!("dot-pulse-diagnostico-{pid}"));
    let registro = datos.join("dot-pulse.json");
    let temporal: PathBuf = registro.with_extension(format!("{pid}.tmp"));
    let _ = fs::remove_file(&solicitud);
    fs::write(&temporal, format!(r#"{{"v":1,"puerto":{port},"pid":{pid}}}"#))?;
    fs::rename(temporal, registro)?;
    thread::Builder::new().name("pulse-diagnostico".into()).spawn(move || loop {
        if fs::remove_file(&solicitud).is_ok() {
            mostrar();
        }
        thread::sleep(Duration::from_millis(250));
    })?;
    Ok(())
}
