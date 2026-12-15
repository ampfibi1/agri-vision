/**
 * Function declarations exposed to Gemini Live (Section 6) and the router that
 * executes them on the server, so API keys, RAG and the vision model never
 * touch the phone.
 */

import { Behavior } from '@google/genai';
import { diagnoseCropDisease } from '../vision_tools/diagnoseCropDisease.js';

export const AGRICULTURAL_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'diagnose_crop_disease',
        description: 'Run CV model on the latest high-res crop image.',
        // BLOCKING: the model waits for the result instead of talking over it,
        // which keeps it from guessing a disease before the classifier answers.
        behavior: Behavior.BLOCKING,
        parameters: {
          type: 'OBJECT',
          properties: {
            crop_type: { type: 'STRING', description: 'e.g. rice, potato' },
            symptom_notes: { type: 'STRING', description: 'Spots or wilt' }
          },
          required: ['crop_type']
        }
      },
      {
        name: 'query_agricultural_knowledge_base',
        description: 'Fetch verified treatment and dosage from RAG.',
        behavior: Behavior.BLOCKING,
        parameters: {
          type: 'OBJECT',
          properties: {
            crop: { type: 'STRING' },
            topic: { type: 'STRING', description: 'Disease or pest query' }
          },
          required: ['crop', 'topic']
        }
      }
    ]
  }
];

/**
 * Create a tool router bound to one live session.
 * @param {object} deps
 * @param {object} deps.knowledgeBase
 * @param {Function} deps.classify
 * @param {Function} deps.getHiResFrame  async () => { data, mimeType } | null
 * @param {number} deps.threshold
 */
export function createToolRouter({ knowledgeBase, classify, getHiResFrame, threshold }) {
  const handlers = {
    diagnose_crop_disease: (args) =>
      diagnoseCropDisease(args, { getImage: getHiResFrame, classify, knowledgeBase, threshold }),
    query_agricultural_knowledge_base: (args) => knowledgeBase.query(args || {})
  };

  return async function executeFunctionCall(call) {
    const handler = handlers[call?.name];
    if (!handler) {
      return { id: call?.id, name: call?.name, response: { status: 'error', message: `Unknown tool ${call?.name}` } };
    }
    try {
      const output = await handler(call.args || {});
      return { id: call.id, name: call.name, response: output };
    } catch (err) {
      console.error(`[tools] ${call.name} failed:`, err);
      return {
        id: call.id,
        name: call.name,
        response: {
          status: 'error',
          message:
            'The tool failed. Do not guess. Tell the farmer you could not check this right now and suggest calling 16123.'
        }
      };
    }
  };
}
