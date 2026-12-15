import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LeafExamination, normalizeFinding } from '../src/vision_tools/examination.js';
import { diagnoseCropDisease } from '../src/vision_tools/diagnoseCropDisease.js';

const leaf = (disease_name, confidence = 0.9, extra = {}) => ({
  disease_name,
  confidence,
  severity: 'moderate',
  image_quality: 'good',
  ...extra
});

describe('Doctor-style multi-leaf examination', () => {
  it('does not name a disease until 5 leaves are examined, then confirms', () => {
    const exam = new LeafExamination();
    exam.reset('rice');
    for (let i = 1; i <= 4; i++) {
      const r = exam.addLeaf(leaf('Rice Blast'), `k${i}`);
      assert.equal(r.status, 'need_more_leaves');
      assert.equal(r.leaves_checked, i);
      assert.equal(r.disease_name, undefined);
    }
    const r = exam.addLeaf(leaf('blast disease', 0.8, { severity: 'severe' }), 'k5');
    assert.equal(r.status, 'ok');
    assert.equal(r.confirmed, true);
    assert.equal(r.leaves_checked, 5);
    assert.equal(r.leaves_agreeing, 5);
    assert.equal(r.severity, 'severe');
    assert.equal(r.confidence, 0.88);
  });

  it('rejects blurry or low-confidence leaves without counting them', () => {
    const exam = new LeafExamination();
    assert.equal(exam.addLeaf(leaf('blast', 0.9, { image_quality: 'blurry' }), 'a').status, 'leaf_rejected');
    assert.equal(exam.addLeaf(leaf('blast', 0.3), 'b').status, 'leaf_rejected');
    assert.equal(exam.acceptedCount, 0);
  });

  it('asks for a different leaf when the same picture comes twice', () => {
    const exam = new LeafExamination();
    exam.addLeaf(leaf('blast'), 'same');
    assert.equal(exam.addLeaf(leaf('blast'), 'same').status, 'same_leaf');
    assert.equal(exam.acceptedCount, 1);
  });

  it('asks for a 6th leaf when 5 disagree, and confirms if the 6th settles it', () => {
    const exam = new LeafExamination();
    exam.reset('rice');
    ['blast', 'blast', 'brown spot', 'blast', 'brown spot'].forEach((d, i) => exam.addLeaf(leaf(d), `k${i}`));
    assert.equal(exam.concluded, false);
    const r = exam.addLeaf(leaf('blast'), 'k6');
    assert.equal(r.status, 'ok');
    assert.equal(r.leaves_agreeing, 4);
  });

  it('is inconclusive after 6 leaves that still disagree', () => {
    const exam = new LeafExamination();
    ['blast', 'brown spot', 'blast', 'brown spot', 'sheath blight', 'brown spot'].forEach((d, i) =>
      exam.addLeaf(leaf(d), `k${i}`)
    );
    assert.equal(exam.concluded, true);
    const r = exam.addLeaf(leaf('blast'), 'k7'); // concluded exams are reset by the tool, not here
    assert.ok(r);
  });

  it('agreeing leaves below the 0.75 confidence threshold are not confirmed', () => {
    const exam = new LeafExamination();
    for (let i = 0; i < 6; i++) exam.addLeaf(leaf('blast', 0.6), `k${i}`);
    assert.equal(exam.concluded, true);
  });

  it('normalises disease names', () => {
    assert.equal(normalizeFinding('Rice Blast (Magnaporthe oryzae)', 'rice'), 'blast');
    assert.equal(normalizeFinding('Blast disease', 'rice'), 'blast');
  });

  it('tool: confirmed exam fetches treatment, then a new exam starts automatically', async () => {
    const exam = new LeafExamination();
    const queries = [];
    const kb = { query: async (a) => (queries.push(a), { status: 'no_verified_match', guidance_source: 'general_knowledge' }) };
    let n = 0;
    const deps = {
      getImage: async () => ({ data: `img-${++n}`, mimeType: 'image/jpeg' }),
      classify: async () => leaf('blast'),
      knowledgeBase: kb,
      examination: exam
    };
    let r;
    for (let i = 0; i < 5; i++) r = await diagnoseCropDisease({ crop_type: 'rice' }, deps);
    assert.equal(r.status, 'ok');
    assert.equal(r.verified_treatment.guidance_source, 'general_knowledge');
    assert.deepEqual(queries, [{ crop: 'rice', topic: 'blast' }]);
    r = await diagnoseCropDisease({ crop_type: 'rice' }, deps);
    assert.equal(r.status, 'need_more_leaves');
    assert.equal(r.leaves_checked, 1);
  });

  it('tool: inconclusive exam does not fetch treatment', async () => {
    const exam = new LeafExamination();
    const kb = { query: async () => assert.fail('should not query') };
    const names = ['blast', 'brown spot', 'sheath blight', 'blast', 'brown spot', 'tungro'];
    let n = 0;
    const deps = {
      getImage: async () => ({ data: `img-${n}`, mimeType: 'image/jpeg' }),
      classify: async () => leaf(names[n++]),
      knowledgeBase: kb,
      examination: exam
    };
    let r;
    for (let i = 0; i < 6; i++) r = await diagnoseCropDisease({ crop_type: 'rice' }, deps);
    assert.equal(r.status, 'inconclusive');
    assert.match(r.instruction, /16123/);
  });
});
