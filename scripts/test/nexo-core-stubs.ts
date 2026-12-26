/**
 * Stand-ins for nexo-core's packages, used only when nexo-core is not next to this repo (CI: it is
 * private and this repo is not). Enough for the daemon to load and start with an empty Nexo folder:
 * no apps, no shared keyring, no Mascota. The real packages are tested in nexo-core.
 */

// @nexo/apps and @nexo/mcp-apps
export const leerRegistro = () => ({ apps: [] });
export const crearHerramientas = () => [];

// @nexo/mascota-cliente
export const avisar = async () => {};
export const cambiarCara = async () => {};

// @nexo/secretos
export const KEY_NAME = "llave-nexo";
export const PROVEEDORES = {};
export const esProveedor = () => false;
export const nexoRoot = () => undefined;
export const keyPath = () => undefined;
export const loadSecret = () => undefined;
export const cargarClave = () => undefined;
export const saveSecret = () => {};
export const deleteSecret = () => {};
export const guardarClave = () => {};
