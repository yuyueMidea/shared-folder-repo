import { SCHEMA_VERSION } from './constants.js';
import { isPlainObject } from './util.js';

/**
 * 协议升级迁移器注册表：key 为"源版本"，函数把 doc 升到 key+1。
 * 现在只有 v1，所以为空；将来 v1->v2 就在这里加 `1: (doc) => ({...})`。
 * 原则：加载时迁移（返回新对象），不改库里的老数据；新字段一律可选且有默认值。
 */
const migrations = {};

export function migrateSurvey(doc) {
  if (!isPlainObject(doc) || !Number.isInteger(doc.schemaVersion)) {
    throw new Error('migrateSurvey: 缺少合法的 schemaVersion');
  }
  if (doc.schemaVersion > SCHEMA_VERSION) {
    throw new Error(`问卷 schemaVersion=${doc.schemaVersion} 高于当前支持的 ${SCHEMA_VERSION}，请升级运行时`);
  }
  let cur = doc;
  while (cur.schemaVersion < SCHEMA_VERSION) {
    const step = migrations[cur.schemaVersion];
    if (!step) throw new Error(`缺少 schemaVersion ${cur.schemaVersion} 的迁移器`);
    cur = step(cur);
  }
  return cur;
}
