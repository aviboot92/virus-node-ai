
import { MemorySaver } from '@langchain/langgraph';
import { MemoryMode } from '../types/chatbot.js';


export async function createCheckpointer() {
  const configuredMode = process.env.MEMORY_MODE?.trim();

  const memoryMode: MemoryMode =
    (configuredMode || 'ephemeral') as MemoryMode;

  switch (memoryMode) {
    case 'ephemeral': {
      console.log('[Memory] Using ephemeral memory');

      return new MemorySaver();
    }

    case 'sqlite': {
      const { createSqliteCheckpointer } = await import(
        './SqliteCheckpointer.js'
      );

      console.log('[Memory] Using SQLite memory');

      return createSqliteCheckpointer();
    }

    case 'postgres': {
      const { createPostgresCheckpointer } = await import(
        './PostgresCheckpointer.js'
      );

      console.log('[Memory] Using PostgreSQL memory');

      return await createPostgresCheckpointer();
    }

    default:
      throw new Error(
        `[Memory] Unsupported MEMORY_MODE: "${configuredMode}". ` +
        'Supported modes: ephemeral, sqlite, postgres.',
      );
  }
}
