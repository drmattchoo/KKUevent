// Two deliberately different events, to prove the scanner and connector are event-agnostic.
const { makeEvent } = require('./gas-mock');

function cfgRows(obj) { return [['Setting', 'Value', 'What it does']].concat(Object.entries(obj).map(([k, v]) => [k, v, ''])); }

function tdcsDemo() {
  const ev = makeEvent();
  ev.ss.addSheet('Config', cfgRows({
    event_name: 'tDCS Conference 2027 (DEMO)',
    participants_sheet: 'Participants',
    log_sheet: 'Check-in log',
    id_column: 'RegID',
    name_column: 'Name',
    display_fields: 'Name, Affiliation, Ticket type, Workshop room, Payment',
    search_fields: 'Name, Phone, Email',
    tag_field: 'Ticket type',
    tag_colors: 'Onsite lecture=#1e6fd9; Lecture + Workshop=#e07b00; Online=#6b7280',
    sessions: 'Day 1, Day 2',
    items: 'Conference kit, Lunch coupon',
    status_field: 'Payment',
    status_ok_values: 'Paid, Waived',
    access_key: ''
  }));
  ev.ss.addSheet('Participants', [
    ['RegID', 'Name', 'Affiliation', 'Ticket type', 'Workshop room', 'Phone', 'Email', 'Payment'],
    ['TDCS-0001', 'Somchai Jaidee', 'KKU Faculty of Medicine', 'Onsite lecture', '', '081-234-5678', 'somchai@example.com', 'Paid'],
    ['TDCS-0002', 'Malee Srisuk', 'Srinagarind Hospital', 'Lecture + Workshop', '4AB', '089-111-2222', 'malee@example.com', 'Paid'],
    ['TDCS-0003', 'Anan Thongdee', 'Mahidol University', 'Lecture + Workshop', '5AB', '086-333-4444', 'anan@example.com', 'Pending'],
    ['TDCS-0004', 'Pim Rattanakul', 'Chiang Mai University', 'Online', '', '092-555-6666', 'pim@example.com', 'Waived']
  ]);
  return ev;
}

function seminarDemo() {
  const ev = makeEvent();
  ev.ss.addSheet('Config', cfgRows({
    event_name: 'Physiology Research Seminar (DEMO)',
    participants_sheet: 'Guests',
    log_sheet: 'Attendance',
    id_column: 'TicketNo',
    name_column: 'Full name',
    display_fields: 'Full name, Department, Category',
    search_fields: 'Full name, Mobile',
    tag_field: 'Category',
    tag_colors: 'Student=#16a34a; Staff=#7c3aed',
    sessions: '',
    items: '',
    status_field: '',
    status_ok_values: '',
    access_key: 'demo-key-123'
  }));
  ev.ss.addSheet('Guests', [
    ['TicketNo', 'Full name', 'Department', 'Category', 'Mobile'],
    ['S-17', 'Kanya Wong', 'Physiology', 'Student', '0810000017'],
    ['S-18', 'Narong Pholsri', 'Pharmacology', 'Staff', '0810000018'],
    [42, 'Numeric Id Person', 'Anatomy', 'Student', '0810000042']
  ]);
  return ev;
}

module.exports = { tdcsDemo, seminarDemo };
