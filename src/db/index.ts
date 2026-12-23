import fs from 'node:fs';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { getTableColumns, getTableName, SQL } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema.ts';
import { STORE_FILE_PATH } from '../../server/storage-paths.ts';
import { readLatestValidStoreFromBackups } from '../../server/backup.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const isPostgresActive = Boolean(process.env['SQL_HOST']);

export const createPool = () => {
  if (!process.env['SQL_HOST']) {
    return null;
  }
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      ssl: false,
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

type Row = Record<string, any>;

function isColumnObj(x: unknown): x is { name: string; table: any; dataType?: string } {
  return Boolean(x && typeof x === 'object' && 'name' in x && 'table' in x);
}

function isTableObj(x: unknown): boolean {
  if (!x || typeof x !== 'object' || isColumnObj(x) || x instanceof SQL) return false;
  try {
    return Boolean(getTableName(x as any));
  } catch {
    return false;
  }
}

const STORE_FILE = STORE_FILE_PATH;

function createInMemoryDb() {
  const tables = new Map<string, Row[]>();
  const nextIds = new Map<string, number>();
  const tableColMap = new Map<string, Map<string, string>>();
  const datePropMap = new Map<string, Set<string>>();

  for (const val of Object.values(schema)) {
    if (isTableObj(val)) {
      const tName = getTableName(val as any);
      tables.set(tName, []);
      nextIds.set(tName, 1);
      const colMap = new Map<string, string>();
      const dateProps = new Set<string>();
      const cols = getTableColumns(val as any);
      for (const [propKey, colDef] of Object.entries(cols)) {
        colMap.set((colDef as any).name, propKey);
        if ((colDef as any).dataType === 'date') {
          dateProps.add(propKey);
        }
      }
      tableColMap.set(tName, colMap);
      datePropMap.set(tName, dateProps);
    }
  }

  // Hydrate persisted store if present on disk, or recover from latest verified backup
  const hydrateFromRaw = (raw: {
    tables?: Record<string, Row[]>;
    nextIds?: Record<string, number>;
  }) => {
    if (raw.tables) {
      for (const [tName, rows] of Object.entries(raw.tables)) {
        if (!tables.has(tName) || !Array.isArray(rows)) continue;
        const dateProps = datePropMap.get(tName) || new Set<string>();
        const hydrated = rows.map((row) => {
          const copy = { ...row };
          for (const dp of dateProps) {
            if (typeof copy[dp] === 'string') {
              const d = new Date(copy[dp]);
              if (!Number.isNaN(d.getTime())) copy[dp] = d;
            }
          }
          return copy;
        });
        tables.set(tName, hydrated);
      }
    }
    if (raw.nextIds) {
      for (const [tName, idVal] of Object.entries(raw.nextIds)) {
        if (typeof idVal === 'number' && idVal >= 1) {
          nextIds.set(tName, idVal);
        }
      }
    }
  };

  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) as {
        tables?: Record<string, Row[]>;
        nextIds?: Record<string, number>;
      };
      hydrateFromRaw(raw);
    } else {
      const recovered = readLatestValidStoreFromBackups();
      if (recovered) {
        console.warn('[App Builder] Primary store missing — recovered state from latest backup.');
        hydrateFromRaw(recovered);
      }
    }
  } catch (err) {
    console.warn('[App Builder] Primary store unreadable, trying latest backup:', err);
    const recovered = readLatestValidStoreFromBackups();
    if (recovered) {
      hydrateFromRaw(recovered);
    }
  }

  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const persistToDiskSync = () => {
    try {
      fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
      const payload = {
        tables: Object.fromEntries(tables.entries()),
        nextIds: Object.fromEntries(nextIds.entries()),
      };
      const tmp = `${STORE_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, STORE_FILE);
    } catch (err) {
      console.error('[App Builder] Failed to persist local store:', err);
    }
  };

  const schedulePersist = () => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      persistToDiskSync();
    }, 10);
  };

  process.once('beforeExit', persistToDiskSync);

  const getRows = (table: any): Row[] => {
    const tName = getTableName(table);
    let arr = tables.get(tName);
    if (!arr) {
      arr = [];
      tables.set(tName, arr);
    }
    return arr;
  };

  const colToProp = (col: any): { tableName: string; propKey: string } => {
    const tableName = getTableName(col.table);
    const map = tableColMap.get(tableName);
    const propKey = map?.get(col.name) || col.name;
    return { tableName, propKey };
  };

  const evalCondition = (cond: any, scope: Map<string, Row>): boolean => {
    if (!cond) return true;
    const chunks = cond.queryChunks as any[] | undefined;
    if (!chunks) return true;

    const sqlChunks = chunks.filter((c) => c instanceof SQL);
    const strText = chunks
      .filter((c) => c && Array.isArray(c.value))
      .map((c) => c.value.join(''))
      .join(' ')
      .toLowerCase();

    if (strText.includes(' and ') || (sqlChunks.length > 0 && !chunks.some((c) => isColumnObj(c)))) {
      return sqlChunks.every((sub) => evalCondition(sub, scope));
    }

    const cols = chunks.filter((c) => isColumnObj(c));
    const params = chunks.filter(
      (c) => c && typeof c === 'object' && 'value' in c && !(c instanceof SQL) && !Array.isArray(c.value),
    );

    if (cols.length === 1 && strText.includes(' in ') && params.length >= 1) {
      const { tableName, propKey } = colToProp(cols[0]);
      const row = scope.get(tableName);
      if (!row) return false;
      const vals = params.flatMap((p) => (Array.isArray(p.value) ? p.value : [p.value]));
      return vals.includes(row[propKey]);
    }

    if (cols.length === 1 && strText.includes('is not null')) {
      const { tableName, propKey } = colToProp(cols[0]);
      const row = scope.get(tableName);
      return Boolean(row && row[propKey] != null);
    }

    if (cols.length === 1 && strText.includes('is null')) {
      const { tableName, propKey } = colToProp(cols[0]);
      const row = scope.get(tableName);
      return Boolean(row && row[propKey] == null);
    }

    if (cols.length === 1 && params.length === 1) {
      const { tableName, propKey } = colToProp(cols[0]);
      const row = scope.get(tableName);
      if (!row) return false;
      const left = row[propKey];
      const right = params[0].value;
      const lNum = left instanceof Date ? left.getTime() : left;
      const rNum = right instanceof Date ? right.getTime() : right;
      if (strText.includes('>=')) return lNum >= rNum;
      if (strText.includes('<=')) return lNum <= rNum;
      if (strText.includes('>')) return lNum > rNum;
      if (strText.includes('<')) return lNum < rNum;
      if (strText.includes('!=') || strText.includes('<>')) return left !== right;
      return left === right;
    }

    if (cols.length === 2) {
      const left = colToProp(cols[0]);
      const right = colToProp(cols[1]);
      const leftRow = scope.get(left.tableName);
      const rightRow = scope.get(right.tableName);
      if (!leftRow || !rightRow) return false;
      return leftRow[left.propKey] === rightRow[right.propKey];
    }

    if (sqlChunks.length > 0) {
      return sqlChunks.every((sub) => evalCondition(sub, scope));
    }
    return true;
  };

  const applyDefaults = (table: any, input: Row): Row => {
    const tName = getTableName(table);
    const cols = getTableColumns(table);
    const out: Row = {};
    for (const [propKey, colDef] of Object.entries(cols) as [string, any][]) {
      if (input[propKey] !== undefined) {
        out[propKey] = input[propKey];
      } else if (propKey === 'id' && colDef.hasDefault) {
        const id = nextIds.get(tName) || 1;
        nextIds.set(tName, id + 1);
        out[propKey] = id;
      } else if (colDef.hasDefault) {
        if (colDef.dataType === 'date' || colDef.default instanceof SQL) {
          out[propKey] = new Date();
        } else if (colDef.default !== undefined) {
          out[propKey] =
            typeof colDef.default === 'object' && colDef.default !== null
              ? structuredClone(colDef.default)
              : colDef.default;
        } else {
          out[propKey] = null;
        }
      } else {
        out[propKey] = null;
      }
    }
    return out;
  };

  const resolvePatchValue = (val: any, existingRow: Row): any => {
    if (val instanceof SQL) {
      const chunks = val.queryChunks as any[];
      const col = chunks.find((c) => isColumnObj(c));
      const str = chunks
        .filter((c) => c && Array.isArray(c.value))
        .map((c) => c.value.join(''))
        .join('');
      if (col) {
        const { propKey } = colToProp(col);
        const match = str.match(/\+\s*(\d+)/);
        const inc = match ? Number(match[1]) : 1;
        return Number(existingRow[propKey] ?? 0) + inc;
      }
    }
    return val;
  };

  const projectRow = (
    projection: Record<string, any> | undefined,
    scope: Map<string, Row>,
    primaryTable: any,
    allMatchingScopes: Map<string, Row>[],
  ): Row => {
    const primaryName = getTableName(primaryTable);
    if (!projection) {
      return { ...(scope.get(primaryName) || {}) };
    }
    const out: Row = {};
    for (const [alias, target] of Object.entries(projection)) {
      if (isTableObj(target)) {
        const tName = getTableName(target);
        out[alias] = { ...(scope.get(tName) || {}) };
      } else if (isColumnObj(target)) {
        const { tableName, propKey } = colToProp(target);
        out[alias] = scope.get(tableName)?.[propKey] ?? null;
      } else if (target instanceof SQL) {
        const text = (target.queryChunks as any[])
          .filter((c) => c && Array.isArray(c.value))
          .map((c) => c.value.join(''))
          .join('')
          .toLowerCase();
        if (text.includes('count(')) {
          out[alias] = allMatchingScopes.length;
        } else {
          out[alias] = null;
        }
      }
    }
    return out;
  };

  const isAggregateProjection = (projection: Record<string, any> | undefined): boolean => {
    if (!projection) return false;
    return Object.values(projection).some(
      (v) =>
        v instanceof SQL &&
        (v.queryChunks as any[])
          .filter((c) => c && Array.isArray(c.value))
          .map((c) => c.value.join(''))
          .join('')
          .toLowerCase()
          .includes('count('),
    );
  };

  return {
    select(projection?: Record<string, any>) {
      let fromTable: any = null;
      const joins: Array<{ table: any; on: any }> = [];
      let whereCond: any = null;
      let orderCols: any[] = [];
      let limitNum: number | null = null;

      const exec = (): Row[] => {
        if (!fromTable) return [];
        const baseName = getTableName(fromTable);
        let scopes: Map<string, Row>[] = getRows(fromTable).map((r) => {
          const m = new Map<string, Row>();
          m.set(baseName, r);
          return m;
        });

        for (const j of joins) {
          const jName = getTableName(j.table);
          const jRows = getRows(j.table);
          const nextScopes: Map<string, Row>[] = [];
          for (const sc of scopes) {
            for (const jr of jRows) {
              const candidate = new Map(sc);
              candidate.set(jName, jr);
              if (evalCondition(j.on, candidate)) {
                nextScopes.push(candidate);
              }
            }
          }
          scopes = nextScopes;
        }

        if (whereCond) {
          scopes = scopes.filter((sc) => evalCondition(whereCond, sc));
        }

        if (isAggregateProjection(projection)) {
          const firstScope = scopes[0] || new Map<string, Row>();
          return [projectRow(projection, firstScope, fromTable, scopes)];
        }

        if (orderCols.length > 0) {
          scopes.sort((a, b) => {
            for (const oc of orderCols) {
              let col = oc;
              let isDesc = false;
              if (oc instanceof SQL) {
                col = (oc.queryChunks as any[]).find((c) => isColumnObj(c));
                const dirStr = (oc.queryChunks as any[])
                  .filter((c) => c && Array.isArray(c.value))
                  .map((c) => c.value.join(''))
                  .join('')
                  .toLowerCase();
                isDesc = dirStr.includes('desc');
              }
              if (!isColumnObj(col)) continue;
              const { tableName, propKey } = colToProp(col);
              const va = a.get(tableName)?.[propKey];
              const vb = b.get(tableName)?.[propKey];
              const na = va instanceof Date ? va.getTime() : va;
              const nb = vb instanceof Date ? vb.getTime() : vb;
              if (na === nb) continue;
              if (na == null) return isDesc ? 1 : -1;
              if (nb == null) return isDesc ? -1 : 1;
              const cmp = na < nb ? -1 : 1;
              return isDesc ? -cmp : cmp;
            }
            return 0;
          });
        }

        if (limitNum !== null) {
          scopes = scopes.slice(0, limitNum);
        }

        return scopes.map((sc) => projectRow(projection, sc, fromTable, scopes));
      };

      const builder: any = {
        from(table: any) {
          fromTable = table;
          return builder;
        },
        innerJoin(table: any, on: any) {
          joins.push({ table, on });
          return builder;
        },
        where(cond: any) {
          whereCond = cond;
          return builder;
        },
        orderBy(...cols: any[]) {
          orderCols = cols;
          return builder;
        },
        limit(n: number) {
          limitNum = n;
          return builder;
        },
        then(resolve: any, reject: any) {
          try {
            return Promise.resolve(exec()).then(resolve, reject);
          } catch (err) {
            return Promise.reject(err).then(resolve, reject);
          }
        },
      };
      return builder;
    },

    insert(table: any) {
      let pendingValues: Row[] = [];
      let ignoreConflict = false;
      let conflictTarget: any = null;
      let conflictSet: Row | null = null;
      let returningProj: Record<string, any> | undefined;
      let hasReturning = false;

      const exec = (): Row[] => {
        const rows = getRows(table);
        const cols = getTableColumns(table);
        const uniqueProps = Object.entries(cols)
          .filter(([, def]: [string, any]) => def.isUnique)
          .map(([k]) => k);

        const affected: Row[] = [];
        for (const raw of pendingValues) {
          let collision: Row | undefined;
          for (const uProp of uniqueProps) {
            if (raw[uProp] !== undefined && raw[uProp] !== null) {
              collision = rows.find((r) => r[uProp] === raw[uProp]);
              if (collision) break;
            }
          }
          if (!collision && conflictTarget) {
            if (Array.isArray(conflictTarget) && conflictTarget.length > 0) {
              const targetCols = conflictTarget.filter(isColumnObj).map((c) => colToProp(c).propKey);
              if (targetCols.length > 0 && targetCols.every((k) => raw[k] !== undefined && raw[k] !== null)) {
                collision = rows.find((r) => targetCols.every((k) => String(r[k]).toLowerCase() === String(raw[k]).toLowerCase()));
              }
            } else if (isColumnObj(conflictTarget)) {
              const { propKey } = colToProp(conflictTarget);
              if (raw[propKey] !== undefined && raw[propKey] !== null) {
                collision = rows.find((r) => r[propKey] === raw[propKey]);
              }
            }
          }

          if (collision) {
            if (ignoreConflict) continue;
            if (conflictSet) {
              for (const [k, v] of Object.entries(conflictSet)) {
                if (v !== undefined) collision[k] = resolvePatchValue(v, collision);
              }
              affected.push(collision);
              continue;
            }
            throw new Error(`Duplicate key value violates unique constraint on ${getTableName(table)}`);
          }

          const inserted = applyDefaults(table, raw);
          rows.push(inserted);
          affected.push(inserted);
        }

        if (affected.length > 0) {
          schedulePersist();
        }
        if (!hasReturning) return [];
        return affected.map((row) => {
          const scope = new Map([[getTableName(table), row]]);
          return projectRow(returningProj, scope, table, [scope]);
        });
      };

      const builder: any = {
        values(vals: Row | Row[]) {
          pendingValues = Array.isArray(vals) ? vals : [vals];
          return builder;
        },
        onConflictDoNothing() {
          ignoreConflict = true;
          return builder;
        },
        onConflictDoUpdate(opts: { target: any; set: Row }) {
          conflictTarget = opts.target;
          conflictSet = opts.set;
          return builder;
        },
        returning(proj?: Record<string, any>) {
          hasReturning = true;
          returningProj = proj;
          return builder;
        },
        then(resolve: any, reject: any) {
          try {
            return Promise.resolve(exec()).then(resolve, reject);
          } catch (err) {
            return Promise.reject(err).then(resolve, reject);
          }
        },
      };
      return builder;
    },

    update(table: any) {
      let patch: Row = {};
      let whereCond: any = null;
      let hasReturning = false;
      let returningProj: Record<string, any> | undefined;

      const exec = (): Row[] => {
        const tName = getTableName(table);
        const rows = getRows(table);
        const updated: Row[] = [];
        for (const r of rows) {
          const scope = new Map([[tName, r]]);
          if (!whereCond || evalCondition(whereCond, scope)) {
            for (const [k, v] of Object.entries(patch)) {
              if (v !== undefined) {
                r[k] = resolvePatchValue(v, r);
              }
            }
            updated.push(r);
          }
        }
        if (updated.length > 0) {
          schedulePersist();
        }
        if (!hasReturning) return [];
        return updated.map((row) => {
          const scope = new Map([[tName, row]]);
          return projectRow(returningProj, scope, table, [scope]);
        });
      };

      const builder: any = {
        set(p: Row) {
          patch = p;
          return builder;
        },
        where(cond: any) {
          whereCond = cond;
          return builder;
        },
        returning(proj?: Record<string, any>) {
          hasReturning = true;
          returningProj = proj;
          return builder;
        },
        then(resolve: any, reject: any) {
          try {
            return Promise.resolve(exec()).then(resolve, reject);
          } catch (err) {
            return Promise.reject(err).then(resolve, reject);
          }
        },
      };
      return builder;
    },

    delete(table: any) {
      let whereCond: any = null;

      const exec = (): Row[] => {
        const tName = getTableName(table);
        const rows = getRows(table);
        const kept: Row[] = [];
        for (const r of rows) {
          const scope = new Map([[tName, r]]);
          if (whereCond && evalCondition(whereCond, scope)) {
            continue;
          }
          kept.push(r);
        }
        tables.set(tName, kept);
        if (kept.length !== rows.length) {
          schedulePersist();
        }
        return [];
      };

      const builder: any = {
        where(cond: any) {
          whereCond = cond;
          return builder;
        },
        then(resolve: any, reject: any) {
          try {
            return Promise.resolve(exec()).then(resolve, reject);
          } catch (err) {
            return Promise.reject(err).then(resolve, reject);
          }
        },
      };
      return builder;
    },
  };
}

let dbInstance: ReturnType<typeof drizzle<typeof schema>>;
const pool = createPool();
if (pool) {
  try {
    dbInstance = drizzle(pool, { schema });
  } catch {
    console.warn('[AI Studio] Database connection failed — using in-memory store');
    dbInstance = createInMemoryDb() as unknown as ReturnType<typeof drizzle<typeof schema>>;
  }
} else {
  console.warn('[AI Studio] SQL_HOST not configured — using in-memory mock database');
  dbInstance = createInMemoryDb() as unknown as ReturnType<typeof drizzle<typeof schema>>;
}

export const db = dbInstance;
