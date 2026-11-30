// Instala y quita los hooks de Pip en Claude Code (~/.claude/settings.json)
// y en Codex (~/.codex/hooks.json). Los dos usan el mismo formato de "hooks".
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const HOME = process.env.PIP_HOME || os.homedir();
const CLAUDE = path.join(HOME, '.claude');
const DIR = path.join(CLAUDE, 'agent-tracker');
const SCRIPT = path.join(DIR, 'pip-hook.js');
const SCRIPT_SRC = path.join(__dirname, 'hook', 'pip-hook.js');
const MARK = 'pip-hook.js';          // identifica nuestros hooks
const LEGACY = '# agent-tracker';    // hooks bash del prototipo

// Con PIP_HOME se prueba todo en una carpeta aparte; si no, Codex respeta CODEX_HOME.
const CODEX = process.env.PIP_HOME ? path.join(HOME, '.codex') : (process.env.CODEX_HOME || path.join(HOME, '.codex'));

// Barras normales: funcionan igual en cmd, PowerShell y Git Bash.
const base = `node "${SCRIPT.replace(/\\/g, '/')}"`;

// Un PreToolUse '*' alcanza: el script decide si guarda el payload completo o liviano.
const TARGETS = {
  claude: {
    file: path.join(CLAUDE, 'settings.json'),
    label: '~/.claude/settings.json',
    command: base,
    events: ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd'],
    matcher: { PreToolUse: '*', PostToolUse: '*' },
    timeout: {},
    needsDir: false,
  },
  codex: {
    file: path.join(CODEX, 'hooks.json'),
    label: '~/.codex/hooks.json',
    command: `${base} codex`,
    // En Codex el permiso es un evento propio (no un Notification) y los subagentes tienen los suyos.
    events: ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest',
      'SubagentStart', 'SubagentStop', 'Stop', 'Interrupt', 'SessionEnd'],
    matcher: { PreToolUse: '*', PostToolUse: '*', PermissionRequest: '*' },
    // Codex corta SessionEnd e Interrupt a los 3 s como máximo.
    timeout: { SessionEnd: 3, Interrupt: 3 },
    needsDir: true,          // sin ~/.codex no hay Codex instalado: no inventamos la carpeta
  },
};

function target(name) {
  const t = TARGETS[name];
  if (!t) throw new Error(`Destino de hooks desconocido: ${name}`);
  return t;
}

function readCfg(t) {
  let raw;
  try { raw = fs.readFileSync(t.file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return { raw: null, cfg: {} }; throw e; }
  if (!raw.trim()) return { raw, cfg: {} };
  let cfg;
  try { cfg = JSON.parse(raw); }
  catch (_) { throw new Error(`${t.label} no es JSON válido`); }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error(`${t.label} no es un objeto JSON`);
  return { raw, cfg };
}

const isOurs = cmd => { const c = String(cmd || ''); return c.includes(MARK) || c.includes(LEGACY); };

function strip(cfg) {
  const h = cfg.hooks;
  if (!h || typeof h !== 'object') return;
  for (const ev of Object.keys(h)) {
    if (!Array.isArray(h[ev])) continue;
    h[ev] = h[ev]
      .map(g => ({ ...g, hooks: (g.hooks || []).filter(x => !isOurs(x.command)) }))
      .filter(g => g.hooks.length);
    if (!h[ev].length) delete h[ev];
  }
  if (!Object.keys(h).length) delete cfg.hooks;
}

function backup(t, raw) {
  if (raw === null) return null;
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  let file = `${t.file}.pip-${stamp}.bak`;
  for (let i = 2; fs.existsSync(file); i++) file = `${t.file}.pip-${stamp}-${i}.bak`;
  fs.writeFileSync(file, raw, 'utf8');
  return file;
}

function copyScript() {
  fs.mkdirSync(DIR, { recursive: true });
  const src = fs.readFileSync(SCRIPT_SRC, 'utf8');
  let cur = null;
  try { cur = fs.readFileSync(SCRIPT, 'utf8'); } catch (_) {}
  if (cur !== src) fs.writeFileSync(SCRIPT, src, 'utf8');
}

// 'on' | 'old' (hooks nuestros pero desactualizados) | 'off' | 'err' | 'none' (Codex no instalado)
function state(name = 'claude') {
  const t = target(name);
  if (t.needsDir && !fs.existsSync(path.dirname(t.file))) return 'none';
  let cfg;
  try { ({ cfg } = readCfg(t)); } catch (_) { return 'err'; }
  const h = cfg.hooks && typeof cfg.hooks === 'object' ? cfg.hooks : {};
  const seen = new Set();
  let legacy = false;
  for (const ev of Object.keys(h)) {
    for (const g of Array.isArray(h[ev]) ? h[ev] : []) {
      for (const x of (g && g.hooks) || []) {
        const c = String(x.command || '');
        if (c.includes(LEGACY)) legacy = true;
        else if (c.includes(MARK)) { if (c === t.command && t.events.includes(ev)) seen.add(ev); else legacy = true; }
      }
    }
  }
  if (seen.size === t.events.length && !legacy) return 'on';
  return seen.size || legacy ? 'old' : 'off';
}

function install(name = 'claude') {
  const t = target(name);
  if (t.needsDir && !fs.existsSync(path.dirname(t.file))) throw new Error(`No encontré ${path.dirname(t.label)}: ¿está instalado?`);
  const { raw, cfg } = readCfg(t);
  copyScript();
  const bak = backup(t, raw);
  strip(cfg);
  cfg.hooks = cfg.hooks || {};
  for (const ev of t.events) {
    const g = { hooks: [{ type: 'command', command: t.command, timeout: t.timeout[ev] || 10 }] };
    if (t.matcher[ev]) g.matcher = t.matcher[ev];
    (cfg.hooks[ev] = cfg.hooks[ev] || []).push(g);
  }
  fs.mkdirSync(path.dirname(t.file), { recursive: true });
  fs.writeFileSync(t.file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return bak;
}

function uninstall(name = 'claude') {
  const t = target(name);
  const { raw, cfg } = readCfg(t);
  if (raw === null) return null;
  const bak = backup(t, raw);
  strip(cfg);
  fs.writeFileSync(t.file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return bak;
}

// Mantiene el script copiado al día si hay hooks puestos en cualquiera de los dos.
function refreshScript() {
  try { if (Object.keys(TARGETS).some(n => !['off', 'none', 'err'].includes(state(n)))) copyScript(); } catch (_) {}
}

function nodeAvailable() {
  return new Promise(res => {
    execFile(process.platform === 'win32' ? 'where' : 'which', ['node'], { windowsHide: true }, err => res(!err));
  });
}

module.exports = { state, install, uninstall, refreshScript, nodeAvailable, HOME, DIR, TARGETS };
