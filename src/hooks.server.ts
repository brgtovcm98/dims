import { initializeDatabase } from '#lib/server/db/index.js';

export const init = async () => {
  await initializeDatabase();
};
