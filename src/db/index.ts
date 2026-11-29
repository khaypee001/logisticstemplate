import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
const { Pool } = pg;
import * as schema from './schema.ts';

declare global {
  var _postgresPool: pg.Pool | undefined;
  var _swiftmoveMockStore: any | undefined;
}

const hasPostgresConfig = Boolean(
  process.env.SQL_HOST || process.env.DATABASE_URL || (process.env.PGHOST && process.env.PGDATABASE)
);

export const createPool = () => {
  if (!hasPostgresConfig) {
    return null;
  }

  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

// --- In-Memory Mock Store Implementation for AI Studio Preview ---
function getInitialStore() {
  return {
    admins: [
      {
        id: 1,
        uid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        email: 'petarh225@gmail.com',
        role: 'admin',
        createdAt: new Date(),
      },
    ],
    users: [
      {
        id: 1,
        uid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        email: 'petarh225@gmail.com',
        customerCode: 'SM-ADMIN01',
        displayName: 'Lead Administrator',
        role: 'admin',
        company: 'SwiftMove Logistics Operations',
        phone: '+1-555-010-0199',
        country: 'United States',
        address: '140 Port Street, Building B, Newark, NJ 07114',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    warehouses: [
      {
        id: 1,
        warehouseId: 'WH-US-01',
        name: 'New York / Newark Logistics Hub',
        code: 'EWR-01',
        country: 'United States',
        city: 'Newark, NJ',
        streetAddress: '140 Port Street, Building B',
        postalCode: '07114',
        phone: '+1 (973) 555-0142',
        contactName: 'James Miller',
        instructions: 'Include Customer Code (SM-XXXXXX) on shipping label line 2.',
        active: true,
        createdAt: new Date(Date.now() - 86400000 * 30),
        updatedAt: new Date(),
      },
      {
        id: 2,
        warehouseId: 'WH-DE-02',
        name: 'Hamburg Sea & Air Cargo Terminal',
        code: 'HAM-02',
        country: 'Germany',
        city: 'Hamburg',
        streetAddress: 'Am Sandtorkai 62, Speicherstadt',
        postalCode: '20457',
        phone: '+49 40 555 2189',
        contactName: 'Klaus Weber',
        instructions: 'Reference SM Customer Code for all inbound deliveries.',
        active: true,
        createdAt: new Date(Date.now() - 86400000 * 25),
        updatedAt: new Date(),
      },
      {
        id: 3,
        warehouseId: 'WH-UK-03',
        name: 'London Heathrow Gateway',
        code: 'LHR-03',
        country: 'United Kingdom',
        city: 'Hounslow, London',
        streetAddress: 'Scarsdale Road, Cargo Point 4',
        postalCode: 'TW6 3AQ',
        phone: '+44 20 7946 0831',
        contactName: 'Sarah Jenkins',
        instructions: 'Consign to SwiftMove UK c/o Customer Code.',
        active: true,
        createdAt: new Date(Date.now() - 86400000 * 20),
        updatedAt: new Date(),
      },
      {
        id: 4,
        warehouseId: 'WH-CN-04',
        name: 'Shenzhen Qianhai Consolidation Center',
        code: 'SZX-04',
        country: 'China',
        city: 'Shenzhen',
        streetAddress: 'Tower 3, Qianhai Freight Boulevard',
        postalCode: '518052',
        phone: '+86 755 8320 9180',
        contactName: 'Li Wei',
        instructions: 'Must include sender tracking and customer SM-ID on packages.',
        active: true,
        createdAt: new Date(Date.now() - 86400000 * 15),
        updatedAt: new Date(),
      },
    ],
    shipments: [
      {
        id: 1,
        trackingNumber: 'SM-204817',
        customerUid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        customerName: 'Nordic Trade Imports',
        customerEmail: 'petarh225@gmail.com',
        mode: 'Ocean Freight (FCL 40 ft)',
        origin: 'Lagos (NGAPP)',
        destination: 'Hamburg (DEHAM)',
        currentLocation: 'North Atlantic Corridor',
        status: 'In Transit',
        progress: 62,
        eta: '06 Dec 2026',
        weightKg: 18400,
        feeCents: 185000,
        feeCurrency: 'GHS',
        carrierRef: 'MV Nordic Horizon · V.418E',
        cargoDescription: '40 ft High Cube Container — Industrial Machinery',
        events: [
          { title: 'Booking confirmed', location: 'Lagos, NG', time: '10 Nov, 09:12 UTC', state: 'done' },
          { title: 'Container gated in at origin', location: 'Apapa Terminal', time: '12 Nov, 14:30 UTC', state: 'done' },
          { title: 'Vessel departed Lagos', location: 'Lagos (NGAPP)', time: '15 Nov, 22:05 UTC', state: 'done' },
          { title: 'In transit — North Atlantic corridor', location: 'At Sea', time: 'Live status', state: 'current' },
          { title: 'Import customs pre-clearance', location: 'Hamburg (DEHAM)', time: 'Est. 03 Dec', state: 'pending' },
          { title: 'Final delivery to consignee', location: 'Hamburg Hub', time: 'Est. 06 Dec', state: 'pending' },
        ],
        createdAt: new Date(Date.now() - 86400000 * 18),
        updatedAt: new Date(),
      },
      {
        id: 2,
        trackingNumber: 'SM-883410',
        customerUid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        customerName: 'MedTech Distribution UK',
        customerEmail: 'petarh225@gmail.com',
        mode: 'Air Freight (Priority Express)',
        origin: 'Shanghai (PVG)',
        destination: 'London (LHR)',
        currentLocation: 'London Heathrow Cargo Hub',
        status: 'Customs Clearance',
        progress: 84,
        eta: '29 Nov 2026',
        weightKg: 640,
        feeCents: 95000,
        feeCurrency: 'GHS',
        carrierRef: 'AWB 176-48291034',
        cargoDescription: 'Temperature-Controlled Diagnostic Components',
        events: [
          { title: 'Air waybill issued', location: 'Shanghai, CN', time: '26 Nov, 07:40 UTC', state: 'done' },
          { title: 'Departed Shanghai Pudong (PVG)', location: 'PVG Air Cargo', time: '26 Nov, 23:15 UTC', state: 'done' },
          { title: 'Arrived London Heathrow (LHR)', location: 'LHR Terminal', time: '27 Nov, 11:05 UTC', state: 'done' },
          { title: 'UK import customs cleared', location: 'London, UK', time: '28 Nov, 06:20 UTC', state: 'current' },
          { title: 'Out for final road delivery', location: 'London, UK', time: 'Est. 29 Nov', state: 'pending' },
        ],
        createdAt: new Date(Date.now() - 86400000 * 2),
        updatedAt: new Date(),
      },
      {
        id: 3,
        trackingNumber: 'SM-519024',
        customerUid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        customerName: 'Bavaria Retail Supply',
        customerEmail: 'petarh225@gmail.com',
        mode: 'Road Transport (Full Truckload)',
        origin: 'Rotterdam, NL',
        destination: 'Munich, DE',
        currentLocation: 'Munich Distribution Dock',
        status: 'Delivered',
        progress: 100,
        eta: 'Delivered 27 Nov 2026',
        weightKg: 11200,
        carrierRef: 'TRK-EU-9042',
        cargoDescription: '24 Euro Pallets — Packaged Consumer Goods',
        events: [
          { title: 'Trailer loaded at Rotterdam hub', location: 'Rotterdam, NL', time: '25 Nov, 08:15 CET', state: 'done' },
          { title: 'Crossed Venlo border checkpoint', location: 'Venlo, NL/DE', time: '25 Nov, 13:40 CET', state: 'done' },
          { title: 'Arrived Munich distribution dock', location: 'Munich, DE', time: '27 Nov, 09:05 CET', state: 'done' },
          { title: 'Proof of delivery signed', location: 'Munich, DE', time: '27 Nov, 09:32 CET', state: 'done' },
        ],
        createdAt: new Date(Date.now() - 86400000 * 4),
        updatedAt: new Date(),
      },
    ],
    quotes: [
      {
        id: 1,
        referenceId: 'Q-M4K9X2',
        customerUid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        name: 'Nordic Trade Imports',
        email: 'petarh225@gmail.com',
        company: 'Nordic Trade AS',
        phone: '+47 21 00 12 34',
        service: 'Ocean Freight',
        origin: 'Lagos, Nigeria',
        destination: 'Hamburg, Germany',
        weight: '18,400 kg (40 ft HC)',
        message: 'Industrial equipment consignment needing standard customs broker pre-entry.',
        status: 'Reviewed',
        quotedAmount: '$4,850 USD',
        adminNotes: 'FCL ocean rate valid until end of month.',
        createdAt: new Date(Date.now() - 86400000 * 20),
        updatedAt: new Date(),
      },
    ],
    packages: [
      {
        id: 1,
        packageCode: 'PKG-782190',
        customerUid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        customerCode: 'SM-ADMIN01',
        customerName: 'Lead Administrator',
        customerEmail: 'petarh225@gmail.com',
        warehouseId: 'WH-US-01',
        warehouseName: 'New York / Newark Logistics Hub',
        sellerTrackingNumber: '1Z9999999999999999',
        status: 'Received at Warehouse',
        progress: 35,
        currentLocation: 'Newark, NJ Hub Dock 4',
        eta: 'Processing for dispatch',
        weightKg: 8,
        feeCents: 45000,
        feeCurrency: 'GHS',
        dimensions: '42 x 30 x 18 cm',
        description: 'Electronic components & display modules',
        notes: 'Handle with care — fragile sensors',
        photos: [],
        events: [
          { title: 'Pre-alert registered by customer', location: 'Personal Warehouse', time: '20 Nov', state: 'done' },
          { title: 'Delivered by courier to Newark facility', location: 'Newark, NJ', time: '23 Nov, 11:20 EST', state: 'done' },
          { title: 'Weighed, inspected & staged in consolidation zone', location: 'Newark Hub', time: '24 Nov, 14:15 EST', state: 'current' },
        ],
        createdAt: new Date(Date.now() - 86400000 * 8),
        updatedAt: new Date(),
      },
      {
        id: 2,
        packageCode: 'PKG-904512',
        customerUid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        customerCode: 'SM-ADMIN01',
        customerName: 'Lead Administrator',
        customerEmail: 'petarh225@gmail.com',
        warehouseId: 'WH-CN-04',
        warehouseName: 'Shenzhen Qianhai Consolidation Center',
        sellerTrackingNumber: 'SF14908823110',
        status: 'Ready for Delivery',
        progress: 95,
        currentLocation: 'Accra / Tema Hub, Ghana',
        eta: 'Ready for pickup',
        weightKg: 4,
        feeCents: 32000,
        feeCurrency: 'GHS',
        dimensions: '35 x 24 x 16 cm',
        description: 'Wireless POS terminals & thermal paper rolls (2 cartons)',
        notes: 'Cleared customs — ready for customer pickup upon payment confirmation',
        photos: [],
        events: [
          { title: 'Received at Shenzhen Hub', location: 'Shenzhen, CN', time: '18 Nov', state: 'done' },
          { title: 'Arrived in Ghana & customs cleared', location: 'Accra / Tema Hub', time: '27 Nov', state: 'done' },
          { title: 'Ready for Pickup / Delivery', location: 'Accra Pickup Desk', time: 'Today', state: 'current' },
        ],
        createdAt: new Date(Date.now() - 86400000 * 5),
        updatedAt: new Date(),
      },
    ],
    invoices: [],
    notifications: [
      {
        id: 1,
        notificationId: 'notif-init-1',
        customerUid: 'eQbKunwSRzLN16KK33PRQmMnqBD3',
        title: 'Welcome to SwiftMove Logistics',
        message: 'Your personal warehouse address has been provisioned. Use your Customer Code SM-ADMIN01 on incoming shipments.',
        read: false,
        packageCode: null,
        createdAt: new Date(Date.now() - 86400000 * 8),
      },
    ],
    site_content: [
      {
        id: 1,
        key: 'homepage',
        heroHeadlinePrefix: 'Moving Your World.',
        heroHeadlineAccent: 'Delivering Confidence.',
        heroSubtitle: 'Reliable freight forwarding and logistics solutions connecting your business to the world.',
        announcementActive: false,
        announcementText: '',
        statShipments: '48,000+',
        statCountries: '120+',
        statOnTime: '98.6%',
        statSupport: '24/7',
        updatedBy: 'petarh225@gmail.com',
        updatedAt: new Date(),
      },
    ],
  };
}

if (!global._swiftmoveMockStore) {
  global._swiftmoveMockStore = getInitialStore();
}

function getTableName(table: any): string {
  return table?._?.name || table?.[Symbol.for('drizzle:Name')] || '';
}

function getTableColMap(table: any): Record<string, string> {
  const map: Record<string, string> = {};
  if (!table) return map;
  for (const [prop, col] of Object.entries(table)) {
    if (col && typeof col === 'object' && (col as any).name) {
      map[(col as any).name] = prop;
      map[prop] = prop;
    }
  }
  return map;
}

function evaluate(row: any, cond: any, colMap: Record<string, string>): boolean {
  if (!cond) return true;
  if (cond.queryChunks) {
    const chunks = cond.queryChunks;
    const sqlChunks = chunks.filter((c: any) => c && c.constructor?.name === 'SQL');
    if (sqlChunks.length > 1) {
      return sqlChunks.every((c: any) => evaluate(row, c, colMap));
    }
    if (sqlChunks.length === 1) {
      return evaluate(row, sqlChunks[0], colMap);
    }
    let colName: string | null = null;
    let paramVal: any = undefined;
    let isIn = false;
    let inValues: any[] = [];
    for (const c of chunks) {
      if (c && (c.constructor?.name === 'PgColumn' || c.name)) {
        colName = c.name;
      } else if (c && c.constructor?.name === 'Param') {
        paramVal = c.value;
      } else if (c && c.constructor?.name === 'StringChunk' && c.value?.some((v: string) => v.includes(' in '))) {
        isIn = true;
      } else if (Array.isArray(c)) {
        inValues = c.map((item: any) => (item?.value !== undefined ? item.value : item));
      }
    }
    if (isIn && colName) {
      const prop = colMap[colName] || colName;
      const actual = row[prop] !== undefined ? row[prop] : row[colName];
      return inValues.includes(actual);
    }
    if (colName !== null) {
      const prop = colMap[colName] || colName;
      const actual = row[prop] !== undefined ? row[prop] : row[colName];
      return actual == paramVal;
    }
  }
  return true;
}

function getSortDetails(orderClause: any): { colName: string; isDesc: boolean } | null {
  if (!orderClause) return null;
  const chunks = orderClause.queryChunks || [];
  let colName: string | null = null;
  let isDesc = true;
  for (const c of chunks) {
    if (c && (c.constructor?.name === 'PgColumn' || c.name)) {
      colName = c.name;
    } else if (c && c.constructor?.name === 'StringChunk' && c.value?.some((v: string) => v.includes(' desc'))) {
      isDesc = true;
    } else if (c && c.constructor?.name === 'StringChunk' && c.value?.some((v: string) => v.includes(' asc'))) {
      isDesc = false;
    }
  }
  return colName ? { colName, isDesc } : null;
}

function createMockDb() {
  const store = global._swiftmoveMockStore;

  const mockDb: any = {
    select: () => ({
      from: (table: any) => {
        const tblName = getTableName(table);
        const colMap = getTableColMap(table);
        let cond: any = null;
        let order: any = null;
        let limitVal: number | null = null;

        const queryObj: any = {
          where: (c: any) => {
            cond = c;
            return queryObj;
          },
          orderBy: (o: any) => {
            order = o;
            return queryObj;
          },
          limit: (n: number) => {
            limitVal = n;
            return queryObj;
          },
          then: (resolve: (val: any) => void) => {
            let list = [...(store[tblName] || [])];
            if (cond) {
              list = list.filter((r) => evaluate(r, cond, colMap));
            }
            if (order) {
              const sort = getSortDetails(order);
              if (sort) {
                const prop = colMap[sort.colName] || sort.colName;
                list.sort((a, b) => {
                  const valA = a[prop] !== undefined ? a[prop] : a[sort.colName];
                  const valB = b[prop] !== undefined ? b[prop] : b[sort.colName];
                  if (valA < valB) return sort.isDesc ? 1 : -1;
                  if (valA > valB) return sort.isDesc ? -1 : 1;
                  return 0;
                });
              }
            }
            if (typeof limitVal === 'number') {
              list = list.slice(0, limitVal);
            }
            resolve(list);
          },
        };
        return queryObj;
      },
    }),

    insert: (table: any) => ({
      values: (values: any) => {
        const tblName = getTableName(table);
        const colMap = getTableColMap(table);
        let onConflict: any = null;

        const insertObj: any = {
          onConflictDoUpdate: (config: any) => {
            onConflict = config;
            return insertObj;
          },
          onConflictDoNothing: () => {
            onConflict = { nothing: true };
            return insertObj;
          },
          returning: () => insertObj,
          then: (resolve: (val: any) => void) => {
            if (!store[tblName]) store[tblName] = [];
            const list = store[tblName];
            const records = Array.isArray(values) ? values : [values];
            const returned: any[] = [];

            for (const r of records) {
              const row = {
                id: list.length + 1,
                createdAt: new Date(),
                updatedAt: new Date(),
                ...r,
              };

              let matchedIndex = -1;
              if (onConflict && onConflict.target) {
                const targetName = onConflict.target.name || onConflict.target;
                const prop = colMap[targetName] || targetName;
                matchedIndex = list.findIndex(
                  (item: any) =>
                    (item[prop] !== undefined && row[prop] !== undefined && item[prop] === row[prop]) ||
                    (item[targetName] !== undefined && row[targetName] !== undefined && item[targetName] === row[targetName])
                );
              }

              if (matchedIndex >= 0) {
                if (onConflict.set) {
                  Object.assign(list[matchedIndex], onConflict.set, { updatedAt: new Date() });
                  returned.push(list[matchedIndex]);
                }
              } else {
                list.push(row);
                returned.push(row);
              }
            }
            resolve(returned);
          },
        };
        return insertObj;
      },
    }),

    update: (table: any) => ({
      set: (updates: any) => {
        const tblName = getTableName(table);
        const colMap = getTableColMap(table);
        let cond: any = null;

        const updateObj: any = {
          where: (c: any) => {
            cond = c;
            return updateObj;
          },
          returning: () => updateObj,
          then: (resolve: (val: any) => void) => {
            if (!store[tblName]) store[tblName] = [];
            const list = store[tblName];
            const returned: any[] = [];

            for (let i = 0; i < list.length; i++) {
              if (evaluate(list[i], cond, colMap)) {
                Object.assign(list[i], updates);
                returned.push(list[i]);
              }
            }
            resolve(returned);
          },
        };
        return updateObj;
      },
    }),

    delete: (table: any) => ({
      where: (c: any) => {
        const tblName = getTableName(table);
        const colMap = getTableColMap(table);

        const deleteObj: any = {
          then: (resolve: (val: any) => void) => {
            if (!store[tblName]) store[tblName] = [];
            const list = store[tblName];
            const beforeCount = list.length;
            store[tblName] = list.filter((r: any) => !evaluate(r, c, colMap));
            resolve({ rowCount: beforeCount - store[tblName].length });
          },
        };
        return deleteObj;
      },
    }),
  };

  return mockDb;
}

let dbInstance: any;

if (hasPostgresConfig) {
  try {
    const pool = createPool();
    if (pool) {
      dbInstance = drizzle(pool, { schema });
    } else {
      dbInstance = createMockDb();
    }
  } catch (err) {
    console.warn('[SwiftMove] Postgres pool initialization failed, using mock database store:', err);
    dbInstance = createMockDb();
  }
} else {
  console.log('[SwiftMove] Cloud SQL credentials not configured — using in-memory mock store with seed data.');
  dbInstance = createMockDb();
}

export const db = dbInstance;
export { schema };
