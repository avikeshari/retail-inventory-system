import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

mongoose.set('strictQuery', true);
mongoose.set('sanitizeFilter', true);

export async function connectDatabase() {
  const connection = await mongoose.connect(env.MONGODB_URI, {
    autoIndex: env.NODE_ENV !== 'production',
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 20,
    minPoolSize: 2
  });
  const hello = await connection.connection.db.admin().command({ hello: 1 });
  if (!hello.setName) {
    await mongoose.disconnect();
    throw new Error('MongoDB replica set is required; connected server did not report a replica-set name.');
  }
  logger.info({ replicaSet: hello.setName }, 'MongoDB replica-set connection established');
  return connection;
}
