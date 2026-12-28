// Creates a sample `products` collection, standing in for the data your app
// already keeps in MongoDB. Safe to run again: products are upserted by SKU,
// and nothing else in the collection is touched.
import "./env.js";
import { MongoClient } from "mongodb";
import { DB_NAME } from "./rag.js";

const products = [
  {
    sku: "TNT-ALP2",
    name: "Alpine 2 Tent",
    category: "Tents",
    price: 289,
    inStock: true,
    description:
      "Two-person, four-season tent for snow and high wind. 2.4 kg, two doors, aluminum poles, rated to -20 °C.",
  },
  {
    sku: "TNT-TRL3",
    name: "Trailhead 3 Tent",
    category: "Tents",
    price: 199,
    inStock: true,
    description:
      "Three-person, three-season tent for summer camping. 3.1 kg, large vestibule, sets up in 5 minutes.",
  },
  {
    sku: "TNT-ULT1",
    name: "Featherlight 1 Tent",
    category: "Tents",
    price: 349,
    inStock: false,
    description:
      "One-person ultralight tent for thru-hikers. 890 g, uses trekking poles instead of tent poles. Back in stock in February.",
  },
  {
    sku: "BAG-DWN10",
    name: "Ember -10 Down Sleeping Bag",
    category: "Sleeping bags",
    price: 259,
    inStock: true,
    description:
      "Goose down sleeping bag, comfort rating -10 °C. Water-resistant shell, packs to the size of a loaf of bread.",
  },
  {
    sku: "BAG-SYN5",
    name: "Drift 5 Synthetic Sleeping Bag",
    category: "Sleeping bags",
    price: 119,
    inStock: true,
    description:
      "Synthetic sleeping bag, comfort rating 5 °C. Stays warm when wet, machine washable. Good for summer and canoe trips.",
  },
  {
    sku: "PCK-RDG55",
    name: "Ridgeline 55 Backpack",
    category: "Backpacks",
    price: 189,
    inStock: true,
    description:
      "55-liter trekking pack with adjustable torso length, hip-belt pockets and a rain cover. For trips of 2 to 5 days.",
  },
  {
    sku: "PCK-DAY22",
    name: "Daytripper 22 Backpack",
    category: "Backpacks",
    price: 79,
    inStock: true,
    description:
      "22-liter day pack with a hydration sleeve and a padded laptop pocket. Works for hikes and the commute.",
  },
  {
    sku: "STV-RAPID",
    name: "Rapid Boil Stove",
    category: "Stoves",
    price: 129,
    inStock: true,
    description:
      "Integrated canister stove that boils 1 liter of water in 3 minutes. Push-button ignition. Fuel sold separately.",
  },
  {
    sku: "JKT-STM",
    name: "Stormshell Rain Jacket",
    category: "Clothing",
    price: 169,
    inStock: true,
    description:
      "Waterproof, breathable 3-layer rain jacket with pit zips and a helmet-compatible hood. Final sale.",
  },
  {
    sku: "LMP-400",
    name: "Glow 400 Headlamp",
    category: "Lighting",
    price: 45,
    inStock: true,
    description:
      "400-lumen rechargeable headlamp with red night mode and 40 hours of battery life on low.",
  },
];

const client = new MongoClient(process.env.MONGODB_URI);
try {
  const col = client.db(DB_NAME).collection("products");
  await col.bulkWrite(
    products.map((p) => ({
      replaceOne: {
        filter: { sku: p.sku },
        replacement: { ...p, updatedAt: new Date() },
        upsert: true,
      },
    })),
  );
  console.log(`Seeded ${products.length} products into ${DB_NAME}.products`);
} finally {
  await client.close();
}
