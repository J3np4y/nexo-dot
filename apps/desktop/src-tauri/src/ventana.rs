//! Lo que Nexo Dot añade a la ventana del panel. Está aquí, fuera de `shell.rs` (archivo del
//! proyecto original), para que actualizar desde gentle-dot dé los menos conflictos posibles:
//! ver docs/cambios-sobre-gentle-dot.md.

use std::path::Path;
use tauri::{LogicalSize, WebviewWindow};

/// Dónde se dejó el panel, en la carpeta de datos de Dot.
const ARCHIVO: &str = "ventana-panel.json";

/// El sitio guardado, en puntos. `shell.rs` ya lo descarta si cae fuera de la pantalla actual y
/// entonces pone el panel a la vista, así que un monitor que ya no está no lo esconde.
pub fn leer(data_dir: &Path) -> Option<(i32, i32)> {
    let texto = std::fs::read_to_string(data_dir.join(ARCHIVO)).ok()?;
    let valor: serde_json::Value = serde_json::from_str(&texto).ok()?;
    let numero = |clave: &str| i32::try_from(valor.get(clave)?.as_i64()?).ok();
    Some((numero("x")?, numero("y")?))
}

/// Guarda el sitio. Si no se puede, solo se pierde el recuerdo.
pub fn guardar(data_dir: &Path, (x, y): (i32, i32)) {
    let texto = serde_json::json!({ "x": x, "y": y }).to_string();
    if let Err(error) = std::fs::write(data_dir.join(ARCHIVO), texto) {
        eprintln!("nexo-dot: no se pudo guardar el sitio de la ventana: {error}");
    }
}

/// Lo que hay que pedir para acabar midiendo `querido`, si pidiendo `querido` salió `medido`.
fn corregido(querido: (i32, i32), medido: (i32, i32)) -> (i32, i32) {
    (2 * querido.0 - medido.0, 2 * querido.1 - medido.1)
}

/// El tamaño que se mide incluye un marco que Windows añade al pedido, así que devolver a la
/// ventana su medida anterior la agrandaba cada vez. Se mide tras pedirla y se descuenta el sobrante.
pub fn ajustar_tamano(ventana: &WebviewWindow, querido: (i32, i32)) {
    let (Ok(fisico), Ok(escala)) = (ventana.outer_size(), ventana.scale_factor()) else {
        return;
    };
    let puntos = |valor: u32| (f64::from(valor) / escala).round() as i32;
    let medido = (puntos(fisico.width), puntos(fisico.height));
    if medido != querido {
        let (ancho, alto) = corregido(querido, medido);
        if let Err(error) = ventana.set_size(LogicalSize::new(f64::from(ancho), f64::from(alto))) {
            eprintln!("nexo-dot: no se pudo ajustar la ventana: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn descuenta_el_marco_que_se_suma_al_pedir_un_tamano() {
        // Pedido 422 y medido 438: hay que pedir 406 para medir 422.
        assert_eq!(corregido((422, 650), (438, 659)), (406, 641));
        assert_eq!(corregido((420, 640), (420, 640)), (420, 640));
    }

    #[test]
    fn recuerda_el_sitio_entre_arranques() {
        let dir = std::env::temp_dir().join(format!("nexo-dot-ventana-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(leer(&dir), None);
        guardar(&dir, (-1200, 40));
        assert_eq!(leer(&dir), Some((-1200, 40)));
        std::fs::write(dir.join(ARCHIVO), "roto").unwrap();
        assert_eq!(leer(&dir), None);
        std::fs::remove_file(dir.join(ARCHIVO)).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
