import express from "express";
import multer from "multer";
import fs from "fs";
import cors from "cors";
import mammoth from "mammoth";
import { createRequire } from "module";
import { ChromaClient } from "chromadb";
import dotenv from "dotenv";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { pipeline } from "@xenova/transformers";
import axios from "axios";
import * as cheerio from "cheerio";

dotenv.config();
const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse");

const app = express();
const upload = multer({ dest: "uploads/" });

const chroma = new ChromaClient({
  host: "localhost",
  port: 8000,
  ssl: false,
});

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// ---------------------------
// Embedder pipeline
// ---------------------------
let embedder;
async function loadEmbedder() {
  if (!embedder) {
    embedder = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
  }
  return embedder;
}

async function getEmbedding(text) {
  const model = await loadEmbedder();
  const output = await model(text, { pooling: "mean", normalize: true });
  return Array.from(output.data);
}

// ---------------------------
// Sanitize collection names
// ---------------------------
function sanitizeCollectionName(name) {
  if (!name) return "org123";
  return name
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_") // replace invalid characters
    .replace(/^[-_.]+|[-_.]+$/g, "");  // remove leading/trailing invalid chars
}

// ---------------------------
// Middleware
// ---------------------------
app.use(cors());
app.use(express.json());

// ---------------------------
// Upload file endpoint
// ---------------------------
app.post("/upload", upload.single("file"), async (req, res) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: "No file uploaded" });

    let text = "";

    if (file.mimetype === "application/pdf") {
      const dataBuffer = fs.readFileSync(file.path);
      const pdfData = await pdfParse(dataBuffer);
      text = pdfData.text;
    } else if (
      file.mimetype ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      const result = await mammoth.extractRawText({ path: file.path });
      text = result.value;
    } else if (file.mimetype === "text/plain") {
      text = fs.readFileSync(file.path, "utf-8");
    } else {
      fs.unlinkSync(file.path);
      return res.status(400).json({ error: "Unsupported file type" });
    }

    fs.unlinkSync(file.path);
    if (!text || text.trim().length === 0)
      return res.status(400).json({ error: "No readable text found" });

    // Normalize & split text
    text = text.normalize("NFC").replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ");
    const sentences = text.split(/([।!?])/).filter(Boolean);
    const chunks = [];
    let tempChunk = "";
    for (const sentence of sentences) {
      if ((tempChunk + sentence).length > 800) {
        chunks.push(tempChunk.trim());
        tempChunk = sentence;
      } else {
        tempChunk += sentence;
      }
    }
    if (tempChunk) chunks.push(tempChunk.trim());

    // Generate embeddings
    const embeddings = [];
    for (const chunk of chunks) {
      const emb = await getEmbedding(chunk);
      embeddings.push(emb);
    }

    const collectionName = sanitizeCollectionName("org123");
    const collection = await chroma.getOrCreateCollection({
      name: collectionName,
      embeddingFunction: async (text) => await getEmbedding(text),
    });

    await collection.add({
      ids: chunks.map((_, i) => `${collectionName}-${file.filename}-${i}`),
      documents: chunks,
      embeddings: embeddings,
    });

    res.json({
      message: "✅ File processed and stored in Chroma knowledge base",
      chunks: chunks.length,
    });
  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({
      error: "Failed to process file",
      details: err.message,
    });
  }
});

// ---------------------------
// Extract text from website
// ---------------------------
app.post("/extract-url", async (req, res) => {
  try {
    const { url, org } = req.body;
    if (!url) return res.status(400).json({ error: "URL is required" });

    // Fetch website HTML
    const { data: html } = await axios.get(url);
    const $ = cheerio.load(html);

    // Extract text content from <p>, <h1>-<h6>
    let text = "";
    $("p, h1, h2, h3, h4, h5, h6, span, div").each((i, el) => {
      text += $(el).text() + " ";
    });

    if (!text || text.trim().length === 0)
      return res.status(400).json({ error: "No readable text found on website" });

    // Normalize & split text
    text = text.normalize("NFC").replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ");
    const sentences = text.split(/([।!?])/).filter(Boolean);
    const chunks = [];
    let tempChunk = "";
    for (const sentence of sentences) {
      if ((tempChunk + sentence).length > 800) {
        chunks.push(tempChunk.trim());
        tempChunk = sentence;
      } else {
        tempChunk += sentence;
      }
    }
    if (tempChunk) chunks.push(tempChunk.trim());

    // Generate embeddings
    const embeddings = [];
    for (const chunk of chunks) {
      const emb = await getEmbedding(chunk);
      embeddings.push(emb);
    }

    const collectionName = sanitizeCollectionName(org || "org123");
    const collection = await chroma.getOrCreateCollection({
      name: collectionName,
      embeddingFunction: async (text) => await getEmbedding(text),
    });

    await collection.add({
      ids: chunks.map((_, i) => `${collectionName}-web-${i}`),
      documents: chunks,
      embeddings: embeddings,
    });

    res.json({
      message: "✅ Website processed and stored in Chroma knowledge base",
      chunks: chunks.length,
    });
  } catch (err) {
    console.error("Website extraction error:", err);
    res.status(500).json({
      error: "Failed to extract website content",
      details: err.message,
    });
  }
});

// ---------------------------
// Query endpoint
// ---------------------------
app.post("/query", async (req, res) => {
  try {
    const { question, org } = req.body;
    if (!question) return res.status(400).json({ error: "Question is required" });

    const collectionName = sanitizeCollectionName(org || "org123");
    const collection = await chroma.getOrCreateCollection({
      name: collectionName,
      embeddingFunction: async (text) => await getEmbedding(text),
    });
    if (!collection)
      return res.status(404).json({ error: "Knowledge base not found" });

    const questionEmbedding = await getEmbedding(question);

    const results = await collection.query({
      queryEmbeddings: [questionEmbedding],
      nResults: 3,
    });

    const context = results?.documents?.[0]?.join(" ") || "No context found";

    const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

    const prompt = `Answer the following question using only the given context.
Context:
${context}

Question:
${question}

Answer:`;

    const result = await model.generateContent(prompt);

    res.json({
      answer: result.response
        .text()
        .replace(/[^\x00-\x7F]/g, "")
        .replace(/[()]/g, "")
        .trim(),
      contextUsed: context,
    });
  } catch (err) {
    console.error("Query error:", err);
    res.status(500).json({
      error: "Failed to generate answer",
      details: err.message,
    });
  }
});

app.listen(5000, () => {
  console.log("🚀 Server running on http://localhost:5000");
});
