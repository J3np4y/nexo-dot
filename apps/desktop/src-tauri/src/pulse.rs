//! Pulse discovery and diagnostic requests under the shared Nexo data directory.
use std::{fs, path::PathBuf, thread, time::Duration};

pub fn iniciar(port: u16, mostrar: impl Fn() + Send + 'static) -> std::io::Result<()> {
    // Aquí, y no en el arranque de la interfaz, porque se llama justo antes de lanzar el asistente.
    #[cfg(windows)]
    if crate::platform::opens_panel_on_start(&std::env::args().collect::<Vec<_>>()) {
        iniciando::mostrar();
    }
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

/// «Iniciando…» (U-D7): un rótulo nativo mientras el panel tarda en aparecer. Se quita solo.
#[cfg(windows)]
mod iniciando {
    use std::{ptr, thread, time::Duration, time::Instant};
    use windows_sys::Win32::Graphics::Gdi::{CreateFontW, DeleteObject};
    use windows_sys::Win32::UI::HiDpi::GetDpiForSystem;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, DispatchMessageW, FindWindowExW, GetSystemMetrics, GetWindowThreadProcessId,
        IsWindowVisible, PeekMessageW, SendMessageW, MSG, PM_REMOVE, SM_CXSCREEN, SM_CYSCREEN, WM_SETFONT, WS_BORDER,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP, WS_VISIBLE,
    };

    /// Lo más que se queda, si el panel no llega a abrirse (el error tiene su propio aviso).
    const LIMITE: Duration = Duration::from_secs(40);
    const CENTRADO: u32 = 0x0001 | 0x0200; // SS_CENTER | SS_CENTERIMAGE

    fn ancho(texto: &str) -> Vec<u16> {
        texto.encode_utf16().chain([0]).collect()
    }

    /// Si el panel de este proceso ya se ve.
    fn panel_a_la_vista(titulo: &[u16]) -> bool {
        let mut ventana = ptr::null_mut();
        loop {
            // SAFETY: cadena terminada en cero; FindWindowExW solo lee.
            ventana = unsafe { FindWindowExW(ptr::null_mut(), ventana, ptr::null(), titulo.as_ptr()) };
            if ventana.is_null() {
                return false;
            }
            let mut pid = 0;
            // SAFETY: `ventana` acaba de devolverla Windows y `pid` es válido.
            unsafe { GetWindowThreadProcessId(ventana, &mut pid) };
            // SAFETY: igual que arriba.
            if pid == std::process::id() && unsafe { IsWindowVisible(ventana) } != 0 {
                return true;
            }
        }
    }

    pub fn mostrar() {
        let lanzado = thread::Builder::new().name("iniciando".into()).spawn(|| {
            let (clase, texto, fuente) = (ancho("STATIC"), ancho("Nexo Dot · Iniciando…"), ancho("Segoe UI"));
            let titulo = ancho(crate::platform::PANEL_TITLE);
            // SAFETY: consultas sin punteros.
            let (dpi, pantalla_x, pantalla_y) =
                unsafe { (GetDpiForSystem() as i32, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
            let escala = |v: i32| v * dpi / 96;
            let (w, h) = (escala(280), escala(72));
            // SAFETY: clase del sistema y cadenas terminadas en cero; la ventana es de este hilo.
            let ventana = unsafe {
                CreateWindowExW(
                    WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                    clase.as_ptr(),
                    texto.as_ptr(),
                    WS_POPUP | WS_VISIBLE | WS_BORDER | CENTRADO,
                    (pantalla_x - w) / 2,
                    (pantalla_y - h) / 2,
                    w,
                    h,
                    ptr::null_mut(),
                    ptr::null_mut(),
                    ptr::null_mut(),
                    ptr::null(),
                )
            };
            if ventana.is_null() {
                return;
            }
            // SAFETY: nombre de fuente terminado en cero.
            let letra = unsafe { CreateFontW(-escala(18), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, fuente.as_ptr()) };
            // SAFETY: ventana y fuente propias.
            unsafe { SendMessageW(ventana, WM_SETFONT, letra as usize, 1) };
            let inicio = Instant::now();
            while inicio.elapsed() < LIMITE && !panel_a_la_vista(&titulo) {
                // SAFETY: MSG a cero es válido como salida; solo se atienden mensajes de este hilo.
                unsafe {
                    let mut mensaje: MSG = std::mem::zeroed();
                    while PeekMessageW(&mut mensaje, ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                        DispatchMessageW(&mensaje);
                    }
                }
                thread::sleep(Duration::from_millis(100));
            }
            // SAFETY: la ventana y la fuente son de este hilo y no se usan más.
            unsafe {
                DestroyWindow(ventana);
                DeleteObject(letra as _);
            }
        });
        if let Err(error) = lanzado {
            eprintln!("nexo-dot: no se pudo mostrar «Iniciando…»: {error}");
        }
    }
}
