// Practice: two "confirm" clicks on the same delivery note, on real PostgreSQL.
// Made-up tables, in a schema of its own. It is a small model, not SIGAM's code.
// Run: npm i pg && DATABASE_URL=postgres://... node double-click-demo.js   (use an empty database)
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, options: '-c search_path=double_click' });
const RUNS = 200;

async function inTransaction(work) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await work(db);
    await db.query('COMMIT');
    return 'ok';
  } catch (error) {
    await db.query('ROLLBACK');
    return error.code ?? error.message;
  } finally {
    db.release();
  }
}

// Before: read, decide, write.
const before = (id) => inTransaction(async (db) => {
  const note = (await db.query('SELECT status FROM notes WHERE id = $1', [id])).rows[0];
  if (note.status !== 'DRAFT') throw new Error('already confirmed');
  const items = (await db.query('SELECT * FROM note_items WHERE note_id = $1 ORDER BY position', [id])).rows;
  for (const item of items) {
    const stock = (await db.query('SELECT quantity FROM stock WHERE product_id = $1', [item.product_id])).rows[0];
    if (stock.quantity < item.quantity) throw new Error('not enough stock');
    await db.query('UPDATE stock SET quantity = quantity - $1 WHERE product_id = $2', [item.quantity, item.product_id]);
  }
  await db.query("UPDATE notes SET status = 'CONFIRMED' WHERE id = $1", [id]);
});

// After: the write itself decides who wins.
const after = (id, order = 'position') => inTransaction(async (db) => {
  const claimed = await db.query("UPDATE notes SET status = 'CONFIRMED' WHERE id = $1 AND status = 'DRAFT'", [id]);
  if (claimed.rowCount === 0) throw new Error('already confirmed');
  const items = (await db.query(`SELECT * FROM note_items WHERE note_id = $1 ORDER BY ${order}`, [id])).rows;
  for (const item of items) {
    const taken = await db.query(
      'UPDATE stock SET quantity = quantity - $1 WHERE product_id = $2 AND quantity >= $1',
      [item.quantity, item.product_id],
    );
    if (taken.rowCount === 0) throw new Error('not enough stock');
  }
});

// notes: one list of [product, quantity] per note
async function reset(stock, notes) {
  await pool.query('TRUNCATE notes, note_items, stock');
  for (const [product, quantity] of stock) await pool.query('INSERT INTO stock VALUES ($1, $2)', [product, quantity]);
  for (const [i, items] of notes.entries()) {
    await pool.query("INSERT INTO notes VALUES ($1, 'DRAFT')", [i + 1]);
    for (const [position, [product, quantity]] of items.entries())
      await pool.query('INSERT INTO note_items VALUES ($1, $2, $3, $4)', [i + 1, position, product, quantity]);
  }
}
const stockOf = async (product) => (await pool.query('SELECT quantity FROM stock WHERE product_id = $1', [product])).rows[0].quantity;

async function main() {
  await pool.query('CREATE SCHEMA IF NOT EXISTS double_click');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notes (id int PRIMARY KEY, status text NOT NULL);
    CREATE TABLE IF NOT EXISTS note_items (note_id int, position int, product_id int, quantity int);
    CREATE TABLE IF NOT EXISTS stock (product_id int PRIMARY KEY, quantity int NOT NULL);`);
  console.log('isolation:', (await pool.query('SHOW transaction_isolation')).rows[0].transaction_isolation);

  for (const [name, confirm] of [['before', before], ['after', after]]) {
    let twice = 0, negative = 0;
    for (let i = 0; i < RUNS; i++) {
      await reset([[1, 100]], [[[1, 10]]]); // same note, clicked twice
      await Promise.all([confirm(1), confirm(1)]);
      if ((await stockOf(1)) !== 90) twice++;
      await reset([[1, 10]], [[[1, 10]], [[1, 10]]]); // two notes, stock for one
      await Promise.all([confirm(1), confirm(2)]);
      if ((await stockOf(1)) < 0) negative++;
    }
    console.log(`${name}: stock taken twice ${twice}/${RUNS}, stock below zero ${negative}/${RUNS}`);
  }

  // Two different notes with the same products in opposite order
  for (const order of ['position', 'product_id']) {
    let deadlocks = 0;
    const runs = order === 'position' ? 15 : RUNS; // each deadlock takes about a second to be detected
    for (let i = 0; i < runs; i++) {
      await reset([[1, 100], [2, 100]], [[[1, 1], [2, 1]], [[2, 1], [1, 1]]]);
      const results = await Promise.all([after(1, order), after(2, order)]);
      if (results.includes('40P01')) deadlocks++;
    }
    console.log(`after, items by ${order}: deadlocks ${deadlocks}/${runs}`);
  }
  await pool.query('DROP SCHEMA double_click CASCADE');
  await pool.end();
}
main();
