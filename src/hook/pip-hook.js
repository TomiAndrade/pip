#!/usr/bin/env node
// Pip hook para Claude Code y Codex.
// Lee el payload del hook por stdin y agrega una línea a
// ~/.claude/agent-tracker/events.jsonl con el formato {"ts":<segundos>,"src":"claude"|"codex","e":{...}}.
// El origen llega por argv ("codex"); sin argumento es Claude Code. Va por argv porque
// algunos payloads (SessionEnd) son idénticos en los dos.
// Nunca escribe en stdout ni sale con error: no debe interferir con el agente.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = process.env.PIP_HOME || os.homedir();
const DIR = path.join(HOME, '.claude', 'agent-tracker');
const LOG = path.join(DIR, 'events.jsonl');
const SRC = process.argv[2] === 'codex' ? 'codex' : 'claude';
// Herramientas cuyo PreToolUse se guarda con el payload completo.
const FULL_TOOLS = new Set([
  'TodoWrite', 'AskUserQuestion', 'ExitPlanMode', 'Task', 'Agent', 'Bash',  // Claude Code
  'update_plan', 'request_user_input', 'spawn_agent',                        // Codex
]);
const MAX_STR = 4000;

function trim(v, depth = 0) {
  if (typeof v === 'string') return v.length > MAX_STR ? v.slice(0, MAX_STR) + '…' : v;
  if (!v || typeof v !== 'object' || depth > 6) return v;
  if (Array.isArray(v)) return v.slice(0, 200).map(x => trim(x, depth + 1));
  const o = {};
  for (const k of Object.keys(v)) o[k] = trim(v[k], depth + 1);
  return o;
}

const chunks = [];
let finished = false;
function finish() {
  if (finished) return;
  finished = true;
  try {
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) return;
    let e = JSON.parse(raw);
    const ev = e.hook_event_name, tool = e.tool_name;
    const lite = ev === 'PostToolUse' || (ev === 'PreToolUse' && !FULL_TOOLS.has(tool));
    if (lite) {
      e = { session_id: e.session_id, hook_event_name: ev, tool_name: tool, cwd: e.cwd, agent_id: e.agent_id };
    } else {
      delete e.tool_response;
      e = trim(e);
    }
    fs.mkdirSync(DIR, { recursive: true });
    // "ts" va primero: el lector arma registros buscando líneas que empiezan con {"ts":
    fs.appendFileSync(LOG, JSON.stringify({ ts: Math.floor(Date.now() / 1000), src: SRC, e }) + '\n');
  } catch (_) {
    // silencio: un evento perdido es mejor que romper la sesión
  } finally {
    process.exit(0);
  }
}

process.stdin.on('data', c => chunks.push(c));
process.stdin.on('end', finish);
process.stdin.on('error', finish);
setTimeout(finish, 4000);
