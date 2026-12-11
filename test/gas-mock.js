// Minimal stand-in for the Google Apps Script services the connector uses,
// so Code.gs can run unchanged in Node for tests.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class Sheet {
  constructor(name, values) { this.name = name; this.values = values || []; this.frozen = 0; }
  getName() { return this.name; }
  getDataRange() {
    const self = this;
    return { getValues: () => self.values.map(r => r.slice()) };
  }
  getRange(row, col, nRows, nCols) {
    const self = this;
    return {
      setValues(v) {
        for (let i = 0; i < nRows; i++) {
          while (self.values.length < row + i) self.values.push([]);
          for (let j = 0; j < nCols; j++) self.values[row - 1 + i][col - 1 + j] = v[i][j];
        }
        return this;
      }
    };
  }
  appendRow(r) { this.values.push(r.slice()); }
  setFrozenRows(n) { this.frozen = n; }
}

class Spreadsheet {
  constructor() { this.sheets = {}; this.tz = 'America/Los_Angeles'; }
  getSpreadsheetTimeZone() { return this.tz; }
  setSpreadsheetTimeZone(t) { this.tz = t; }
  getSheetByName(n) { return this.sheets[n] || null; }
  insertSheet(n) { this.sheets[n] = new Sheet(n, []); return this.sheets[n]; }
  addSheet(n, values) { this.sheets[n] = new Sheet(n, values); return this.sheets[n]; }
}

function makeEvent() {
  const ss = new Spreadsheet();
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(text) { return { text, setMimeType() { return this; }, getContent() { return this.text; } }; }
    },
    LockService: { getDocumentLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Logger: { log() {} },
    console
  };
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
  vm.runInContext(code, ctx, { filename: 'Code.gs' });
  return {
    ss, ctx,
    get(params) { return JSON.parse(ctx.doGet({ parameter: params }).getContent()); },
    post(body, params) { return JSON.parse(ctx.doPost({ parameter: params || {}, postData: { contents: JSON.stringify(body) } }).getContent()); }
  };
}

module.exports = { makeEvent };
