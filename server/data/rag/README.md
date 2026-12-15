# Verified agricultural knowledge base (RAG corpus)

The live assistant may only give treatment, pesticide, fungicide, fertilizer or
dosage advice that comes from documents in `corpus/`. While `corpus/` is empty,
every treatment question gets the safe answer ("no verified guidance, contact
your Upazila Agriculture Officer or call 16123").

## Adding a source

Only add text copied from **official, verified** sources: BARI / BRRI / DAE
extension manuals, university crop guides, government-approved pesticide labels.
Do not paraphrase dosages.

1. Convert the manual section to plain text (copy from the PDF, or use any
   PDF-to-text tool), one disease or pest per file if possible.
2. Save it as `corpus/<something>.md` with a front-matter header:

   ```
   ---
   crop: rice
   disease_or_pest: blast
   growth_stage: tillering to heading
   region: Bangladesh
   source_title: BRRI Adhunik Dhaner Chash (2024), Chapter X
   source_url: https://brri.gov.bd/...
   year: 2024
   ---
   (exact text from the manual, English or Bangla)
   ```

   `crop` should be one of: rice, tomato, potato, brinjal, chili, gourd, mango,
   jute, wheat, maize (Bangla or English names are normalised).
3. Rebuild the index:

   ```bash
   npm --prefix server run rag:ingest
   ```

   With `GEMINI_API_KEY` set this stores dense embeddings (`GEMINI_EMBEDDING_MODEL`,
   default `gemini-embedding-2`) for hybrid search. Without a key it builds a
   keyword-only (BM25) index, which still works.
4. Commit `corpus/` and `index.json`, or let the deploy build run the ingest step.

## How retrieval decides

- Chunks of ~400–600 tokens with 15% overlap, each tagged with the metadata above.
- Hybrid search: BM25 keyword match + embedding similarity, fused by rank.
- A question naming a specific term (e.g. a chemical brand) that appears nowhere
  in the corpus returns `no_verified_match` instead of a guess.
