
import { ChatOllama } from '@langchain/ollama';

import { createChatbotGraph } from './chatbot.graph.js';
import type { ChatbotGraph, MemoryMode } from '../types/chatbot.js';

import { createCheckpointer } from '../memory/index.js';
import { RagService } from '../rag/RagService.js';

export class VirusChatbot {
  private chatbotModel: ChatOllama;
  private chatbotGraph!: ChatbotGraph;
  private ragService: RagService;

  private initializationPromise: Promise<void>;

  constructor() {
    this.chatbotModel = new ChatOllama({
      model: 'llama3.2',
      temperature: 0,
    });

    this.ragService = new RagService();

    this.initializationPromise = this.initialize();
  }

  /**
   * Initializes the selected memory provider and chatbot graph.
   */
  private async initialize(): Promise<void> {
    const checkpointer = await createCheckpointer();

    this.chatbotGraph = createChatbotGraph(
      this.chatbotModel,
      checkpointer,
    );

    console.log('[VirusChatbot] Chatbot initialized successfully');
  }

  /**
   * Waits until chatbot initialization is complete.
   */
  async ready(): Promise<void> {
    await this.initializationPromise;
  }

  /**
   * Processes a user message using conversation memory and RAG.
   */
  async chat(
    message: string,
    threadId: string,
    _memoryMode?: MemoryMode,
  ): Promise<string> {
    await this.ready();

    const context = await this.ragService.retrieve(message, 3);

    const result = await this.chatbotGraph.invoke(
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
2. If the user provides personal information such as their name, acknowledge it and remember it through conversation memory.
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
  }
}
