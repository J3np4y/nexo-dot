use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

const MAX_MARKDOWN: u64 = 2 * 1024 * 1024;

#[derive(serde::Serialize)]
pub struct EntradaJournal {
    proyecto: String,
    fecha: String,
}

fn proyecto_valido(proyecto: &str) -> bool {
    (1..=63).contains(&proyecto.len())
        && proyecto.as_bytes()[0].is_ascii_alphanumeric()
        && proyecto
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn fecha_valida(fecha: &str) -> bool {
    let bytes = fecha.as_bytes();
    if bytes.len() != 10
        || !bytes.iter().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                *b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
    {
        return false;
    }
    let year = fecha[..4].parse::<u16>().unwrap_or_default();
    let month = fecha[5..7].parse::<usize>().unwrap_or_default();
    let day = fecha[8..].parse::<u8>().unwrap_or_default();
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let lengths = [
        0,
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    day > 0 && lengths.get(month).is_some_and(|max| day <= *max)
}

fn directorio() -> Result<PathBuf, String> {
    let temas = crate::temas::temas_dir().ok_or("No se encontró la raíz local de Nexo.")?;
    let datos = temas
        .parent()
        .ok_or("No se encontró la carpeta de datos.")?;
    let diario = datos.join("dev-journal");
    let entradas = diario.join("entradas");
    for path in [datos, diario.as_path(), entradas.as_path()] {
        if let Ok(meta) = fs::symlink_metadata(path) {
            if !meta.is_dir() || meta.file_type().is_symlink() {
                return Err("Carpeta de diario inválida.".into());
            }
        }
    }
    Ok(entradas)
}

fn leer(raiz: &Path, proyecto: &str, fecha: &str) -> Result<String, String> {
    if !proyecto_valido(proyecto) || !fecha_valida(fecha) {
        return Err("Elige un proyecto y una fecha válidos.".into());
    }
    let raiz = raiz
        .canonicalize()
        .map_err(|_| "El diario local está vacío.")?;
    let carpeta = raiz.join(proyecto);
    let archivo = carpeta.join(format!("{fecha}.md"));
    let meta = fs::symlink_metadata(&archivo).map_err(|_| "La entrada ya no está disponible.")?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > MAX_MARKDOWN {
        return Err("La entrada del diario es inválida.".into());
    }
    if carpeta.canonicalize().ok().as_ref() != Some(&carpeta) {
        return Err("Carpeta de proyecto inválida.".into());
    }
    let mut texto = String::new();
    fs::File::open(archivo)
        .map_err(|_| "No se pudo abrir la entrada.")?
        .take(MAX_MARKDOWN + 1)
        .read_to_string(&mut texto)
        .map_err(|_| "No se pudo leer el Markdown local.")?;
    let cabecera =
        format!("---\nv: 1\nid: {proyecto}/{fecha}\nproyecto: {proyecto}\nfecha: {fecha}\n");
    if !texto.starts_with(&cabecera)
        || !texto.lines().take(10).any(|l| l == "visibilidad: privada")
        || texto.len() as u64 > MAX_MARKDOWN
    {
        return Err("El Markdown no coincide con la entrada seleccionada.".into());
    }
    let integridad = texto
        .lines()
        .take(10)
        .find_map(|linea| linea.strip_prefix("integridad: "))
        .ok_or("La entrada del diario no tiene una revisión verificable.")?;
    let documento = texto.replacen(
        &format!(
            "integridad: {integridad}
"
        ),
        "",
        1,
    );
    if format!("{:x}", Sha256::digest(documento.as_bytes())) != integridad {
        return Err("La entrada tiene una edición externa. Revísala en Deck.".into());
    }
    Ok(texto)
}

#[tauri::command]
pub fn journal_listar() -> Result<Vec<EntradaJournal>, String> {
    let raiz = directorio()?;
    if !raiz.exists() {
        return Ok(Vec::new());
    }
    let mut entradas = Vec::new();
    let proyectos = fs::read_dir(raiz).map_err(|_| "No se pudo consultar el diario local.")?;
    for proyecto in proyectos.flatten() {
        if !proyecto
            .file_type()
            .is_ok_and(|t| t.is_dir() && !t.is_symlink())
        {
            continue;
        }
        let nombre = proyecto.file_name();
        let Some(nombre) = nombre.to_str().filter(|n| proyecto_valido(n)) else {
            continue;
        };
        let Ok(archivos) = fs::read_dir(proyecto.path()) else {
            continue;
        };
        for entrada in archivos.flatten() {
            if !entrada
                .file_type()
                .is_ok_and(|t| t.is_file() && !t.is_symlink())
            {
                continue;
            }
            let nombre_archivo = entrada.file_name();
            if let Some(fecha) = nombre_archivo
                .to_str()
                .and_then(|n| n.strip_suffix(".md"))
                .filter(|f| fecha_valida(f))
            {
                entradas.push(EntradaJournal {
                    proyecto: nombre.into(),
                    fecha: fecha.into(),
                });
            }
        }
    }
    entradas.sort_by(|a, b| b.fecha.cmp(&a.fecha).then(a.proyecto.cmp(&b.proyecto)));
    Ok(entradas)
}

#[tauri::command]
pub fn journal_abrir(proyecto: String, fecha: String) -> Result<String, String> {
    leer(&directorio()?, &proyecto, &fecha)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rechaza_identificadores_y_fechas_invalidas() {
        assert!(!proyecto_valido("../alfa"));
        assert!(!proyecto_valido("foo\\bar"));
        assert!(!fecha_valida("2026-02-29"));
        assert!(!fecha_valida("2026-13-01"));
        assert!(fecha_valida("2028-02-29"));
        assert!(proyecto_valido("nexo-core"));
    }

    #[test]
    fn abre_la_revision_local_y_rechaza_ediciones_externas() {
        let base = std::env::var_os("NEXO_JOURNAL_TEST_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")));
        let id = getrandom::u64().expect("id de fixture");
        let carpeta = base.join(format!(".prueba-journal-dot-{id}"));
        let proyecto = carpeta.join("alfa");
        fs::create_dir_all(&proyecto).unwrap();
        let archivo = proyecto.join("2026-12-16.md");
        let documento = "---
v: 1
id: alfa/2026-12-16
proyecto: alfa
fecha: 2026-12-16
zona: Europe/Madrid
revision: 2
visibilidad: privada
---
# Entrada de prueba
";
        let firma = format!("{:x}", Sha256::digest(documento.as_bytes()));
        let markdown = documento.replacen(
            "visibilidad: privada
",
            &format!(
                "visibilidad: privada
integridad: {firma}
"
            ),
            1,
        );
        fs::write(&archivo, &markdown).unwrap();
        let leido = leer(&carpeta, "alfa", "2026-12-16");
        fs::write(
            &archivo,
            markdown.replace("Entrada de prueba", "Edición externa"),
        )
        .unwrap();
        let editado = leer(&carpeta, "alfa", "2026-12-16");
        let arbitrario = leer(&carpeta, "../alfa", "2026-12-16");
        fs::remove_dir_all(carpeta).unwrap();
        assert_eq!(leido.as_deref(), Ok(markdown.as_str()));
        assert!(editado.is_err());
        assert!(arbitrario.is_err());
    }
}
