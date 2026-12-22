// Vercel Node.js Serverless Function Entrypoint (handles all /api/* requests)
// Works seamlessly with both Supabase (PostGIS + Storage) and Neon Postgres via DATABASE_URL.

import { createAppHandler } from '../server/index.mjs';

let handlerPromise = null;

function getHandler() {
  if (!handlerPromise) {
    handlerPromise = createAppHandler({
      // On Vercel without DATABASE_URL, fallback to /tmp so demo preview still boots without EROFS crash
      dataDir: process.env.OPENFIBER_DATA_DIR || '/tmp/openfiber/projects',
      photosDir: process.env.OPENFIBER_PHOTOS_DIR || '/tmp/openfiber/photos',
      usersFile: process.env.OPENFIBER_USERS_FILE || '/tmp/openfiber/users.json',
      databaseUrl: process.env.DATABASE_URL || '',
    }).catch((err) => {
      handlerPromise = null;
      throw err;
    });
  }
  return handlerPromise;
}

export default async function handler(req, res) {
  const app = await getHandler();
  return app(req, res);
}
