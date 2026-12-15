import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseCropDisease } from '../src/vision_tools/diagnoseCropDisease.js';
import { createToolRouter, AGRICULTURAL_TOOLS } from '../src/live_api/tools.js';

const CLEAR = { data: 'Y2xlYXI=', mimeType: 'image/jpeg' };
const BLURRY = { data: 'Ymx1cnJ5', mimeType: 'image/jpeg' };

// Stand-in classifier: "clear" image -> confident blast, "blurry" -> low confidence.
const fakeClassify = async ({ imageBase64 }) =>
  imageBase64 === CLEAR.data
    ? { disease_name: 'rice blast', confidence: 0.91, severity: 'moderate', image_quality: 'good', backend: 'fake' }
    : { disease_name: 'rice blast', confidence: 0.42, severity: 'unclear', image_quality: 'blurry', backend: 'fake' };

function fakeKb() {
  const calls = [];
  return {
    calls,
    async query(args) {
      calls.push(args);
      return { status: 'ok', results: [{ source_title: 'Fixture', text: 'FIXTURE-DOSE-1' }] };
    }
  };
}

describe('Vision tool routing (Section 8 check 4: CV confidence gate)', () => {
  it('declares the two spec tools with required params', () => {
    const decls = AGRICULTURAL_TOOLS[0].functionDeclarations;
    assert.deepEqual(
      decls.map((d) => d.name),
      ['diagnose_crop_disease', 'query_agricultural_knowledge_base']
    );
    assert.deepEqual(decls[0].parameters.required, ['crop_type']);
    assert.deepEqual(decls[1].parameters.required, ['crop', 'topic']);
  });

  it('clear image (>= 0.75) returns disease and immediately calls RAG', async () => {
    const kb = fakeKb();
    const res = await diagnoseCropDisease(
      { crop_type: 'rice' },
      { getImage: async () => CLEAR, classify: fakeClassify, knowledgeBase: kb, threshold: 0.75 }
    );
    assert.equal(res.status, 'ok');
    assert.equal(res.disease_name, 'rice blast');
    assert.equal(res.confidence, 0.91);
    assert.equal(res.severity, 'moderate');
    assert.deepEqual(kb.calls, [{ crop: 'rice', topic: 'rice blast' }]);
    assert.equal(res.verified_treatment.status, 'ok');
  });

  it('blurry image (< 0.75) returns low_confidence, asks for retry and does not call RAG', async () => {
    const kb = fakeKb();
    const res = await diagnoseCropDisease(
      { crop_type: 'rice' },
      { getImage: async () => BLURRY, classify: fakeClassify, knowledgeBase: kb, threshold: 0.75 }
    );
    assert.equal(res.status, 'low_confidence');
    assert.equal(res.confidence, 0.42);
    assert.equal(res.disease_name, undefined);
    assert.match(res.instruction, /closer/);
    assert.equal(kb.calls.length, 0);
  });

  it('exactly 0.75 passes the gate', async () => {
    const res = await diagnoseCropDisease(
      { crop_type: 'rice' },
      {
        getImage: async () => CLEAR,
        classify: async () => ({ disease_name: 'blast', confidence: 0.75, severity: 'mild' }),
        knowledgeBase: fakeKb()
      }
    );
    assert.equal(res.status, 'ok');
  });

  it('no camera frame returns no_image', async () => {
    const res = await diagnoseCropDisease({ crop_type: 'rice' }, { getImage: async () => null, classify: fakeClassify });
    assert.equal(res.status, 'no_image');
  });

  it('router executes calls by name and keeps the call id', async () => {
    const kb = fakeKb();
    const exec = createToolRouter({ knowledgeBase: kb, classify: fakeClassify, getHiResFrame: async () => CLEAR, threshold: 0.75 });
    const r1 = await exec({ id: 'c1', name: 'query_agricultural_knowledge_base', args: { crop: 'rice', topic: 'blast' } });
    assert.equal(r1.id, 'c1');
    assert.equal(r1.response.status, 'ok');
    const r2 = await exec({ id: 'c2', name: 'nope', args: {} });
    assert.equal(r2.response.status, 'error');
  });
});
