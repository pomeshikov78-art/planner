/* WFM · integ-env — изоляция состояния серверных integ-тестов (TST-02/R-14).
   Импортируется ПЕРВЫМ: создаёт временный каталог и перенаправляет все PT_* файлы
   состояния туда, чтобы прогоны не создавали/не удаляли файлы в дереве репозитория. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
export const DIR = mkdtempSync(path.join(tmpdir(), 'wfm-integ-'));
const set = (k, v) => { process.env[k] = v; };
set('PT_CANON', path.join(DIR, 'plan-tabel-canon.json'));
set('PT_HIST_DIR', path.join(DIR, 'hist'));
set('PT_AUDIT', path.join(DIR, 'plan-tabel-server-audit.jsonl'));
set('PT_SIG_FILE', path.join(DIR, 'plan-tabel-sigs.json'));
set('PT_CHAT_FILE', path.join(DIR, 'plan-tabel-chat.json'));
set('PT_XCHG_FILE', path.join(DIR, 'plan-tabel-xchg.json'));
set('PT_MAP_FILE', path.join(DIR, 'plan-tabel-xchg-map.json'));
set('PT_BRIG_FILE', path.join(DIR, 'plan-tabel-brigades.json'));
set('PT_BUDGET_FILE', path.join(DIR, 'plan-tabel-budgets.json'));  /* имя переменной сервера — PT_BUDGET_FILE */
set('PT_BACKUP_DIR', path.join(DIR, 'backups'));
