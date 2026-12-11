import { ChatOllama } from '@langchain/ollama';
import { MemorySaver } from '@langchain/langgraph';

import { createChatbotGraph } from './chatbot.graph.js';
import { ChatbotGraph, type MemoryMode } from '../types/chatbot.js';

import { getPostgresCheckpointer } from '../memory/PostgresCheckpointer.js';
import { sqliteCheckpointer } from '../memory/SqliteCheckpointer.js';
import { RagService } from '../rag/RagService.js';

// Typed error for PostgreSQL-specific failures.
export class PostgresInitError extends Error {
  constructor(original: Error) {
    super('Failed to initialize PostgreSQL checkpointer');
    this.name = 'PostgresInitError';
    this.message = original.message;
    this.stack = original.stack;
    // Preserve the original error as `cause` for diagnostics.
    Object.defineProperty(this, 'cause', { value: original, enumerable: false });
  }
}

export class VirusChatbot {
  // This is state is responsible for model
  private chatbotModel: ChatOllama;
  // This is the Graph state instances
  // Ephemeral mode — in-memory, no persistence.
  private ephemeralGraph: ChatbotGraph;
  // SQLite mode — persistent file-backed storage.
  private sqliteGraph: ChatbotGraph;
  // PostgreSQL mode — lazily initialized and deduplicated.
  private postgreGraph?: ChatbotGraph;
  // Promise-guarded concurrent init for postgres graph.
  private postgreInitPromise?: Promise<ChatbotGraph>;
  // This is the RAG_SERVICE State.
  private ragService: RagService;

  // Initialising modal and graph state instances using constructor
  constructor() {
    this.chatbotModel = new ChatOllama({
      model: 'llama3.2',
      temperature: 0,
    });
    this.ephemeralGraph = createChatbotGraph(
      this.chatbotModel,
      new MemorySaver(),
    );
    this.sqliteGraph = createChatbotGraph(
      this.chatbotModel,
      sqliteCheckpointer,
    );
    this.ragService = new RagService();
  }

  // Get graph by memory mode — concurrent-safe for postgres.
  private async getGraph(memoryMode: MemoryMode): Promise<ChatbotGraph> {
    switch (memoryMode) {
      case 'ephemeral':
        return this.ephemeralGraph;

      case 'postgres':
        if (!this.postgreInitPromise) {
          this.postgreInitPromise = (async () => {
            const checkpointer = await getPostgresCheckpointer();
            const graph = createChatbotGraph(
              this.chatbotModel,
              checkpointer,
            );
            this.postgreGraph = graph;
            return graph;
          })().catch((err: Error) => {
            // On failure, reset the promise so callers can retry.
            this.postgreInitPromise = undefined;
            const typedErr = new PostgresInitError(err);
            throw typedErr;
          });
        }
        return this.postgreInitPromise;

      case 'sqlite':
        return this.sqliteGraph;

      default:
        return this.sqliteGraph;
    }
  }

  // Heart of the ARCHITECTURE. Refer README docs
  async chat(message: string, threadId: string, memoryMode: MemoryMode) {
    const graph = await this.getGraph(memoryMode);
    const context = await this.ragService.retrieve(message, 3);
    try {
      const result = await graph.invoke(
        {
          messages: [
            {
              role: 'human',
              content: `
You are a conversational AI assistant with persistent conversation memory.

Use the conversation history to answer normal conversational questions and remember information the user has previously provided.

Use the provided knowledge when the user's question requires information from the knowledge base.

Knowledge:
${context || '(No relevant knowledge was found.)'}

User message:
${message}

Rules:
1. If this is normal conversation, respond naturally.
2. If the user provides personal information such as their name, acknowledge it and remember it through the conversation memory.
3. If the user asks about something discussed earlier, use the conversation history.
4. If the question requires knowledge from the knowledge base, use the provided Knowledge.
5. Do not invent facts that are not present in the conversation history or Knowledge.
6. If a factual knowledge question cannot be answered from the Knowledge, say:
"I don't have enough information in my knowledge base."
`,
            },
          ],
        },
        {
          configurable: {
            thread_id: threadId,
          },
        },
      );

      const lastMessage = result.messages[result.messages.length - 1];

      if (!lastMessage) {
        throw new Error('No response received from chatbot');
      }

      const content = lastMessage.content;

      if (typeof content === 'string') {
        return content;
      }

      return content
        .map((block) => {
          if (typeof block === 'string') {
            return block;
          }

          if ('text' in block) {
            return block.text;
          }

          return '';
        })
        .join('');
    } catch (error) {
      // Typed error discrimination by mode — not fragile string matching.
      if (memoryMode === 'postgres') {
        if (error instanceof PostgresInitError) {
          console.error('PostgreSQL initialization failed:', error);

          throw new Error(
          'PostgreSQL is unavailable. Please install and start PostgreSQL, or use SQLite instead.',
            );
          }
        // If it's a regular error (e.g., connection issue during invocation), preserve the cause.
        console.error('PostgreSQL invocation error:', error);

        throw new Error(
          'PostgreSQL checkpointer failed during operation.',
        );
      }

      // Non-postgres errors: re-throw as-is with original cause intact.
      throw error;
    }
  }
}
