# Pip

Widget flotante para Windows que muestra el estado de tus sesiones de Claude Code.

## Uso

```
npm install
npm start
```

Al abrir Pip por primera vez tocá **Agregar hooks**: suma hooks a `~/.claude/settings.json`
(antes guarda una copia `settings.json.pip-<fecha>.bak`) y copia el script
`~/.claude/agent-tracker/pip-hook.js`. Las sesiones de Claude Code que arranques después
escriben sus eventos en `~/.claude/agent-tracker/events.jsonl` y Pip los muestra.
Los hooks necesitan `node` en el PATH.

**Codex** (si existe `~/.codex`): **Conectar Codex** suma los mismos hooks a `~/.codex/hooks.json`
(copia `hooks.json.pip-<fecha>.bak`), con el argumento `codex` para que cada línea del log
lleve `"src":"codex"`. Codex saltea hooks nuevos o cambiados hasta que los aprobás: `/hooks`
en la CLI o Settings › Hooks en la app. Pip avisa mientras no haya llegado ningún evento de Codex.
`notify` de `config.toml` no se usa: acepta un solo programa (Codex Desktop ya lo ocupa) y solo
avisa fin de turno.

- Arrastrá la pastilla desde los puntitos de la izquierda; la posición se recuerda.
- Click en el agente principal o en uno de la lista para ver sus tareas y el último comando.
- Las sesiones terminadas tienen una **×** para sacarlas de la lista, y **Opciones › Quitar
  terminadas** saca todas. Se recuerda entre aperturas; si la sesión vuelve a tener actividad, reaparece.
- **Tocá la mascota** para achicar Pip: queda solo ella, que igual cambia según el estado. Volvé a
  tocarla para agrandarlo. Una notificación clickeada también lo agranda. La ventana se ancla por el
  borde derecho (la mascota queda a la derecha y al agrandarse crece hacia la izquierda) y nunca se
  sale de la pantalla.
- **Opciones** (pie del panel): quitar terminadas, achicar, ocultar y desconectar Claude Code / Codex.
- La **×** chiquita en la esquina de la pastilla (aparece al pasar el mouse) oculta Pip; vuelve
  desde el ícono de la bandeja.
- **Ir a Claude** trae Claude Desktop al frente; en sesiones de Codex es **Ir a Codex** (la ventana
  de Codex Desktop es un `ChatGPT.exe` del paquete `OpenAI.Codex_*`). Una sesión de la CLI en una
  terminal no se puede enfocar.
- Codex: `update_plan` hace de lista de tareas, `request_user_input` es una pregunta,
  `PermissionRequest` es un pedido de permiso, los subagentes se cuentan con `SubagentStart/Stop`
  e `Interrupt` deja la sesión esperando tu mensaje.
- Ícono en la bandeja: Mostrar/Ocultar y Salir.
- **Quitar hooks** (pie del panel) saca solo los hooks de Pip.

## Instalador

```
npm run dist
```

Genera `dist/Pip Setup <versión>.exe`. `npm run icons` regenera los íconos desde la grilla pixel art.

## Estructura

- `src/main.js`: ventana, bandeja, lectura de `events.jsonl` con `fs.watch`, notificaciones, IPC.
- `src/preload.js`: API `window.pip` para el renderer.
- `src/hooks.js`: instalar/quitar hooks en `settings.json`.
- `src/hook/pip-hook.js`: el comando del hook (Node, sin Git Bash).
- `src/renderer/`: el widget (HTML/CSS/JS del prototipo).

Para probar sin tocar tu `~/.claude`, definí `PIP_HOME` apuntando a otra carpeta antes de `npm start`.

## Licencia

Este proyecto se publica bajo la licencia MIT. Las fuentes Nunito y JetBrains Mono se incluyen bajo la SIL Open Font License 1.1; los textos están en `licenses/`.
