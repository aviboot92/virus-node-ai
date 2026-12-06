
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';

export function createSqliteCheckpointer() {
  return SqliteSaver.fromConnString('./data/chatbot.db');
}
