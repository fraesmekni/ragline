# What is RAG?

**RAG** stands for **retrieval-augmented generation**. It's how you make an AI model answer questions about _your_ documents: a company handbook, course notes, a product catalog.

The idea fits in one sentence: **before the model answers, find the passages of your documents that are about the question, and give them to the model with the question.**

This course explains each step with interactive demos. They use real output from Ragline, a TypeScript RAG library, on a small example: the help center of a fictional outdoor shop. No coding or math background is needed.

## The problem RAG solves

A language model (LLM) only knows what was in its training data. It has never seen your shop's return policy or your lecture notes. Ask it anyway, and it will either say it doesn't know, or worse, give a confident generic answer.

<WhyRag />

Notice three things:

1. **Without RAG**, the model answers about refunds and shipping "in general", and has never heard of the TNT-TRL3 tent.
2. **With RAG**, the same model gives the shop's exact rules, and shows where each fact comes from.
3. **For the off-topic question**, the RAG version says "I don't know". That's a feature: it's told to answer only from the documents.

::: tip Why not just retrain the model on my documents?
Training (fine-tuning) is slow and expensive, has to be redone every time a document changes, and the model still can't tell you _where_ a fact came from. With RAG, updating a document takes seconds, and every answer can cite its sources.
:::

## The big picture

RAG has two phases:

- **Ingest**, once per document: cut the documents into passages, turn each passage into a vector (a list of numbers that captures its meaning), and save them.
- **Query**, for every question: turn the question into a vector, find the passages with the closest vectors, and give them to the model with the question.

<PipelineFlow />

## The course

Each page builds on the previous one, with a demo to play with and a few things to try.

| Lesson                                        | You'll learn                                                        |
| --------------------------------------------- | ------------------------------------------------------------------- |
| 1. [Chunking](/learn/chunking)                | why documents are cut into passages, and how big they should be     |
| 2. [Embeddings and search](/learn/embeddings) | how text becomes numbers, and how the right passages are found      |
| 3. [Better search](/learn/better-search)      | hybrid search for exact words, and reranking                        |
| 4. [The prompt and the answer](/learn/answer) | what the model actually receives, and why it can say "I don't know" |
| 5. [Architecture](/learn/architecture)        | how a real app is built around RAG, and keeps users' data apart     |

## Words you'll meet

| Word              | Meaning                                                                  |
| ----------------- | ------------------------------------------------------------------------ |
| **LLM**           | Large language model: the AI that writes text, like GPT, Claude or Llama |
| **Chunk**         | A passage of a document, a few sentences long                            |
| **Embedding**     | A list of numbers that represents the meaning of a text                  |
| **Vector**        | Another word for that list of numbers                                    |
| **Vector store**  | A database that can find the vectors closest to another one              |
| **Retrieval**     | Finding the passages that match a question                               |
| **Prompt**        | Everything sent to the LLM: rules, passages and question                 |
| **Hallucination** | When a model states something false with confidence                      |
| **Context**       | The passages given to the model with the question                        |
