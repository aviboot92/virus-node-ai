
import {
  END,
  MessagesValue,
  START,
  StateGraph,
  StateSchema,
} from '@langchain/langgraph';

import type { ChatOllama } from '@langchain/ollama';

import { createCheckpointer } from '../memory/index.js';

const chatbotState = new StateSchema({
  messages: MessagesValue,
});

export async function createChatbotGraph(model: ChatOllama) {
  const chatbotNode = async (
    state: typeof chatbotState.State,
  ) => {
    const modelResponse = await model.invoke(state.messages);

    return {
      messages: [modelResponse],
    };
  };

  const checkpointer = await createCheckpointer();

  return new StateGraph(chatbotState)
    .addNode('chatbot', chatbotNode)
    .addEdge(START, 'chatbot')
    .addEdge('chatbot', END)
    .compile({
      checkpointer,
    });
}
