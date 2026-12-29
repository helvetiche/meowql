const SALES_SAMPLE_TABLE = "sales_demo";

const CUSTOMERS = [
  "Acme Corp",
  "Globex",
  "Initech",
  "Umbrella Co",
  "Soylent",
  "Hooli",
  "Stark Industries",
  "Wayne Enterprises",
  "Wonka Industries",
  "Pied Piper",
];

const PRODUCTS: { name: string; category: string; price: number }[] = [
  { name: "MeowQL Pro License", category: "Software", price: 299 },
  { name: "Analytics Add-on", category: "Software", price: 149 },
  { name: "Annual Support Plan", category: "Services", price: 199 },
  { name: "Cloud Sync", category: "Software", price: 99 },
  { name: "Data Migration Kit", category: "Services", price: 249 },
  { name: "Starter License", category: "Software", price: 79 },
  { name: "Backup Vault", category: "Software", price: 129 },
  { name: "Team Seats (5)", category: "Software", price: 349 },
  { name: "Training Workshop", category: "Services", price: 499 },
  { name: "Priority Support", category: "Services", price: 179 },
];

const REGIONS = ["North America", "Europe", "APAC", "LATAM"];
const STATUSES = ["paid", "paid", "pending", "paid", "refunded"];

function esc(value: string): string {
  return value.replace(/'/g, "''");
}

function buildSalesSampleSql(): string {
  const rows = Array.from({ length: 50 }, (_, index) => {
    const orderDate = new Date(Date.UTC(2026, 0, 5 + index * 7))
      .toISOString()
      .slice(0, 10);
    const customer = CUSTOMERS[(index * 3 + 1) % CUSTOMERS.length];
    const product = PRODUCTS[(index * 7 + 2) % PRODUCTS.length];
    const region = REGIONS[(index * 5) % REGIONS.length];
    const status = STATUSES[(index * 2) % STATUSES.length];
    const quantity = 1 + ((index * 5 + 3) % 9);
    const unitPrice = product.price;
    const revenue = quantity * unitPrice;
    return {
      id: index + 1,
      orderDate,
      customer,
      product,
      region,
      status,
      quantity,
      unitPrice,
      revenue,
    };
  });

  const values = rows
    .map(
      (row) =>
        `(${row.id}, '${row.orderDate}', '${esc(row.customer)}', '${esc(row.product.name)}', '${esc(row.product.category)}', '${esc(row.region)}', ${row.quantity}, ${row.unitPrice.toFixed(2)}, ${row.revenue.toFixed(2)}, '${row.status}')`,
    )
    .join(",\n  ");

  return `DROP TABLE IF EXISTS ${SALES_SAMPLE_TABLE};
CREATE TABLE ${SALES_SAMPLE_TABLE} (
  id integer PRIMARY KEY,
  order_date date NOT NULL,
  customer varchar(80) NOT NULL,
  product varchar(80) NOT NULL,
  category varchar(40) NOT NULL,
  region varchar(40) NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(10,2) NOT NULL,
  revenue numeric(12,2) NOT NULL,
  status varchar(20) NOT NULL
);
INSERT INTO ${SALES_SAMPLE_TABLE} (id, order_date, customer, product, category, region, quantity, unit_price, revenue, status) VALUES
  ${values};`;
}

/** Creates a disposable `sales_demo` table with 50 deterministic mock orders. */
export const SALES_SAMPLE_SEED_SQL = buildSalesSampleSql();

/** Selects the mock sales dataset for display in the console. */
export const SALES_SAMPLE_QUERY = `SELECT id, order_date, customer, product, category, region, quantity, unit_price, revenue, status FROM ${SALES_SAMPLE_TABLE} ORDER BY id;`;
