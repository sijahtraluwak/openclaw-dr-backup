/**
 * googleAITools.js — AI / ML Google API tools
 * Covers: Dialogflow, Cloud TTS, Cloud STT, Translate, Natural Language,
 *         Video Intelligence, Document AI, Vertex AI (Gemini chat/embed)
 */
const { google } = require("googleapis");
const path = require("path");

function getAuth(agentId) {
  const clientPath = path.join("/root/rag/agents", agentId, "google_auth", "googleClient.js");
  const client = require(clientPath);
  return client.oauth2Client;
}
function getProjectId(agentId) {
  const credsPath = path.join("/root/rag/agents", agentId, "google_auth", "credentials.json");
  const creds = require(credsPath);
  // Use numeric project number from client_id — more reliable than string project_id
  // client_id format: "{projectNumber}-{suffix}.apps.googleusercontent.com"
  const clientId = creds.installed?.client_id || creds.web?.client_id || "";
  const numericId = clientId.split("-")[0];
  if (/^\d+$/.test(numericId)) return numericId;
  return creds.installed?.project_id || creds.web?.project_id || "unknown";
}

const AI_TOOL_DEFS = [

  // ── Dialogflow ES ──
  { name: "dialogflow_detect_intent", description: "Send text to a Dialogflow ES agent and get the matched intent + response",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, sessionId:{type:"string"}, text:{type:"string"}, languageCode:{type:"string"} }, required:["agentId","sessionId","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const df = google.dialogflow({ version:"v2", auth });
      const session = `projects/${projectId}/agent/sessions/${args.sessionId}`;
      const res = await df.projects.agent.sessions.detectIntent({ session, requestBody:{ queryInput:{ text:{ text:args.text, languageCode:args.languageCode||"en" } } } });
      return res.data;
    }
  },
  { name: "dialogflow_list_intents", description: "List all intents in a Dialogflow ES agent",
    input_schema: { type: "object", properties: { agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const df = google.dialogflow({ version:"v2", auth });
      const res = await df.projects.agent.intents.list({ parent:`projects/${projectId}/agent` });
      return res.data;
    }
  },
  { name: "dialogflow_list_entity_types", description: "List entity types in a Dialogflow ES agent",
    input_schema: { type: "object", properties: { agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const df = google.dialogflow({ version:"v2", auth });
      const res = await df.projects.agent.entityTypes.list({ parent:`projects/${projectId}/agent` });
      return res.data;
    }
  },

  // ── Cloud Text-to-Speech ──
  { name: "tts_synthesize", description: "Convert text to speech audio using Google Cloud TTS. Optionally uploads to Drive (provide drive_filename). Always returns drive_file_id when Drive upload succeeds so the audio can be passed to video_compose.",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, text:{type:"string"}, languageCode:{type:"string"}, voiceName:{type:"string"}, audioEncoding:{type:"string"}, drive_filename:{type:"string",description:"If set, upload audio to Drive under this filename and return drive_file_id. Required for use with video_compose."} }, required:["agentId","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const tts = google.texttospeech({ version:"v1", auth });
      const res = await tts.text.synthesize({ requestBody:{ input:{ text:args.text }, voice:{ languageCode:args.languageCode||"en-US", name:args.voiceName||undefined }, audioConfig:{ audioEncoding:args.audioEncoding||"MP3" } } });
      const audioBase64 = res.data.audioContent || "";
      const result = { audioContentLength: audioBase64.length, encoding: args.audioEncoding||"MP3" };
      if (args.drive_filename && audioBase64) {
        try {
          const googleClientPath = `/root/rag/agents/${args.agentId}/google_auth/googleClient.js`;
          const gc = require(googleClientPath);
          const drive = gc.getDriveClientFresh ? gc.getDriveClientFresh() : gc.getDriveClient();
          const driveClient = drive instanceof Promise ? await drive : drive;
          const { Readable } = require("stream");
          const audioBuf = Buffer.from(audioBase64, "base64");
          const mimeType = (args.audioEncoding||"MP3").toUpperCase() === "OGG_OPUS" ? "audio/ogg" : "audio/mpeg";
          const up = await driveClient.files.create({ requestBody:{ name: args.drive_filename }, media:{ mimeType, body: Readable.from(audioBuf) }, fields:"id,name,webViewLink" });
          try { await driveClient.permissions.create({ fileId: up.data.id, requestBody:{ role:"reader", type:"anyone" } }); } catch(_) {}
          result.drive_file_id = up.data.id;
          result.drive_url = `https://drive.google.com/file/d/${up.data.id}/view`;
          result.drive_filename = args.drive_filename;
          console.log(`[tts_synthesize] uploaded ${args.drive_filename} to Drive -> ${up.data.id}`);
        } catch (driveErr) {
          result.drive_upload_error = driveErr.message;
          console.error(`[tts_synthesize] Drive upload failed: ${driveErr.message}`);
        }
      }
      result.success = (audioBase64.length > 0);
      return result;
    }
  },
  { name: "tts_list_voices", description: "List available TTS voices",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, languageCode:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const tts = google.texttospeech({ version:"v1", auth });
      const res = await tts.voices.list({ languageCode:args.languageCode||undefined });
      return res.data;
    }
  },

  // ── Cloud Speech-to-Text ──
  { name: "stt_recognize", description: "Transcribe audio using Google Cloud Speech-to-Text (short audio, sync)",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, audioContent:{type:"string",description:"base64-encoded audio"}, encoding:{type:"string"}, sampleRateHertz:{type:"number"}, languageCode:{type:"string"} }, required:["agentId","audioContent"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const speech = google.speech({ version:"v1", auth });
      const res = await speech.speech.recognize({ requestBody:{ config:{ encoding:args.encoding||"LINEAR16", sampleRateHertz:args.sampleRateHertz||16000, languageCode:args.languageCode||"en-US" }, audio:{ content:args.audioContent } } });
      return res.data;
    }
  },

  // ── Cloud Translate ──
  { name: "translate_text", description: "Translate text using Google Cloud Translate v3",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, text:{type:"string"}, targetLanguage:{type:"string"}, sourceLanguage:{type:"string"} }, required:["agentId","text","targetLanguage"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const translate = google.translate({ version:"v3", auth });
      const res = await translate.projects.locations.translateText({ parent:`projects/${projectId}/locations/global`, requestBody:{ contents:[args.text], targetLanguageCode:args.targetLanguage, sourceLanguageCode:args.sourceLanguage||undefined } });
      return res.data;
    }
  },
  { name: "translate_detect_language", description: "Detect the language of text",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, text:{type:"string"} }, required:["agentId","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const translate = google.translate({ version:"v3", auth });
      const res = await translate.projects.locations.detectLanguage({ parent:`projects/${projectId}/locations/global`, requestBody:{ content:args.text } });
      return res.data;
    }
  },
  { name: "translate_list_languages", description: "List supported translation languages",
    input_schema: { type: "object", properties: { agentId:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const translate = google.translate({ version:"v3", auth });
      const res = await translate.projects.locations.getSupportedLanguages({ parent:`projects/${projectId}/locations/global` });
      return res.data;
    }
  },

  // ── Cloud Natural Language ──
  { name: "nlp_analyze_sentiment", description: "Analyze sentiment of text",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, text:{type:"string"} }, required:["agentId","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const lang = google.language({ version:"v1", auth });
      const res = await lang.documents.analyzeSentiment({ requestBody:{ document:{ type:"PLAIN_TEXT", content:args.text } } });
      return res.data;
    }
  },
  { name: "nlp_analyze_entities", description: "Extract entities from text",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, text:{type:"string"} }, required:["agentId","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const lang = google.language({ version:"v1", auth });
      const res = await lang.documents.analyzeEntities({ requestBody:{ document:{ type:"PLAIN_TEXT", content:args.text } } });
      return res.data;
    }
  },
  { name: "nlp_classify_text", description: "Classify text into categories",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, text:{type:"string"} }, required:["agentId","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const lang = google.language({ version:"v1", auth });
      const res = await lang.documents.classifyText({ requestBody:{ document:{ type:"PLAIN_TEXT", content:args.text } } });
      return res.data;
    }
  },
  { name: "nlp_analyze_syntax", description: "Analyze syntax (tokenize, parse) of text",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, text:{type:"string"} }, required:["agentId","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const lang = google.language({ version:"v1", auth });
      const res = await lang.documents.analyzeSyntax({ requestBody:{ document:{ type:"PLAIN_TEXT", content:args.text } } });
      return res.data;
    }
  },

  // ── Video Intelligence ──
  { name: "video_annotate", description: "Annotate a video (labels, shots, explicit content) via Cloud Video Intelligence",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, inputUri:{type:"string",description:"gs:// URI"}, features:{type:"array",items:{type:"string"},description:"LABEL_DETECTION, SHOT_CHANGE_DETECTION, EXPLICIT_CONTENT_DETECTION, etc."} }, required:["agentId","inputUri","features"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const vi = google.videointelligence({ version:"v1", auth });
      const res = await vi.videos.annotate({ requestBody:{ inputUri:args.inputUri, features:args.features } });
      return res.data; // returns operation — poll with operation name
    }
  },

  // ── Document AI ──
  { name: "documentai_list_processors", description: "List Document AI processors",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, location:{type:"string"} }, required:["agentId"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const dai = google.documentai({ version:"v1", auth });
      const res = await dai.projects.locations.processors.list({ parent:`projects/${projectId}/locations/${args.location||"us"}` });
      return res.data;
    }
  },
  { name: "documentai_process", description: "Process a document with a Document AI processor",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, processorName:{type:"string"}, rawDocument:{type:"object",properties:{content:{type:"string"},mimeType:{type:"string"}}} }, required:["agentId","processorName","rawDocument"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const dai = google.documentai({ version:"v1", auth });
      const res = await dai.projects.locations.processors.process({ name:args.processorName, requestBody:{ rawDocument:args.rawDocument } });
      return res.data;
    }
  },

  // ── Vertex AI / Gemini ──
  { name: "vertex_gemini_generate", description: "[UNAVAILABLE] Vertex AI Gemini — GCP project has not accepted Vertex AI generative AI Terms of Service. Use gemini_generate instead (works now, same capability).",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, model:{type:"string"}, prompt:{type:"string"}, location:{type:"string"} }, required:["agentId","prompt"] },
    handler: async (args) => {
      return { success: false, error: "vertex_gemini_generate is not available: GCP project has not accepted Vertex AI generative AI Terms of Service. Use the gemini_generate tool instead — it works now and provides the same capability via gemini-2.5-flash." };
    }
  },
  { name: "vertex_embed_text", description: "Generate text embeddings using Vertex AI",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, text:{type:"string"}, model:{type:"string"}, location:{type:"string"} }, required:["agentId","text"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const loc = args.location || "us-central1";
      const model = args.model || "text-embedding-004";
      const aiplatform = google.aiplatform({ version:"v1", auth });
      const endpoint = `projects/${projectId}/locations/${loc}/publishers/google/models/${model}`;
      const res = await aiplatform.projects.locations.publishers.models.predict({ endpoint, requestBody:{ instances:[{ content:args.text }] } });
      return res.data;
    }
  },

  // ── Cloud Vision (extended beyond existing) ──
  { name: "vision_detect_text", description: "OCR — detect text in an image",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, imageUri:{type:"string",description:"gs:// or https:// image URI"} }, required:["agentId","imageUri"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const vision = google.vision({ version:"v1", auth });
      const source = args.imageUri.startsWith("gs://") ? { imageUri:args.imageUri } : { imageUri:args.imageUri };
      const res = await vision.images.annotate({ requestBody:{ requests:[{ image:{ source }, features:[{ type:"TEXT_DETECTION" }] }] } });
      return res.data;
    }
  },
  { name: "vision_detect_faces", description: "Detect faces in an image",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, imageUri:{type:"string"} }, required:["agentId","imageUri"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const vision = google.vision({ version:"v1", auth });
      const res = await vision.images.annotate({ requestBody:{ requests:[{ image:{ source:{ imageUri:args.imageUri } }, features:[{ type:"FACE_DETECTION" }] }] } });
      return res.data;
    }
  },
  { name: "vision_detect_logos", description: "Detect logos in an image",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, imageUri:{type:"string"} }, required:["agentId","imageUri"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const vision = google.vision({ version:"v1", auth });
      const res = await vision.images.annotate({ requestBody:{ requests:[{ image:{ source:{ imageUri:args.imageUri } }, features:[{ type:"LOGO_DETECTION" }] }] } });
      return res.data;
    }
  },
  { name: "vision_safe_search", description: "Detect explicit content in an image (SafeSearch)",
    input_schema: { type: "object", properties: { agentId:{type:"string"}, imageUri:{type:"string"} }, required:["agentId","imageUri"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const vision = google.vision({ version:"v1", auth });
      const res = await vision.images.annotate({ requestBody:{ requests:[{ image:{ source:{ imageUri:args.imageUri } }, features:[{ type:"SAFE_SEARCH_DETECTION" }] }] } });
      return res.data;
    }
  },

  // ── Vertex AI AutoML Training ──
  { name: "vertex_create_automl_training_job", description: "Create an AutoML training pipeline on Vertex AI (tabular/image/text classification or regression)",
    input_schema: { type:"object", properties:{ agentId:{type:"string"}, displayName:{type:"string"}, datasetId:{type:"string",description:"Vertex AI dataset ID"}, modelDisplayName:{type:"string"}, predictionType:{type:"string",description:"classification or regression"}, targetColumn:{type:"string",description:"Target column for tabular AutoML"}, location:{type:"string"}, budgetMilliNodeHours:{type:"integer"} }, required:["agentId","displayName","datasetId","predictionType"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId); const projectId = getProjectId(args.agentId);
      const loc = args.location || "us-central1";
      const aiplatform = google.aiplatform({ version:"v1", auth });
      const pipeline = {
        displayName: args.displayName,
        trainingTaskDefinition: "gs://google-cloud-aiplatform/schema/trainingjob/definition/automl_tabular_1.0.0.yaml",
        trainingTaskInputs: {
          targetColumn: args.targetColumn || "",
          predictionType: args.predictionType,
          optimizationObjective: args.predictionType === "regression" ? "minimize-rmse" : "minimize-log-loss",
          trainBudgetMilliNodeHours: args.budgetMilliNodeHours || 1000
        },
        inputDataConfig: { datasetId: args.datasetId },
        modelToUpload: { displayName: args.modelDisplayName || args.displayName }
      };
      const res = await aiplatform.projects.locations.trainingPipelines.create({
        parent: `projects/${projectId}/locations/${loc}`,
        requestBody: pipeline
      });
      return res.data;
    }
  },
  {
    name: "vision_analyze_drive_image",
    description: "Download a Google Drive image file and analyze it with Vision AI. Use this to visually inspect photos stored in Drive — rooms, damage, documents, products. Returns labels, detected objects, text, and dominant colors.",
    input_schema: { type: "object", properties: {
      agentId: { type: "string" },
      file_id: { type: "string", description: "Google Drive file ID from drive_list_files or the Drive URL" },
      features: { type: "array", items: { type: "string" }, description: "Vision features: LABEL_DETECTION, OBJECT_LOCALIZATION, TEXT_DETECTION, FACE_DETECTION, IMAGE_PROPERTIES. Defaults to all three main ones." }
    }, required: ["agentId", "file_id"] },
    handler: async (args) => {
      const auth = getAuth(args.agentId);
      const drive = google.drive({ version: "v3", auth });
      const vision = google.vision({ version: "v1", auth });
      const fileRes = await drive.files.get(
        { fileId: args.file_id, alt: "media" },
        { responseType: "arraybuffer" }
      );
      const imageBase64 = Buffer.from(fileRes.data).toString("base64");
      const features = (args.features || ["LABEL_DETECTION", "OBJECT_LOCALIZATION", "IMAGE_PROPERTIES"]).map(f => ({ type: f, maxResults: 15 }));
      const visionRes = await vision.images.annotate({
        requestBody: { requests: [{ image: { content: imageBase64 }, features }] }
      });
      const r = visionRes.data.responses?.[0] || {};
      return {
        success: true,
        labels: (r.labelAnnotations || []).map(l => ({ description: l.description, score: (l.score * 100).toFixed(0) + "%" })),
        objects: (r.localizedObjectAnnotations || []).map(o => ({ name: o.name, score: (o.score * 100).toFixed(0) + "%" })),
        text: r.fullTextAnnotation?.text?.slice(0, 1000) || null,
        dominant_colors: (r.imagePropertiesAnnotation?.dominantColors?.colors || []).slice(0, 5).map(c => ({
          rgb: `rgb(${Math.round(c.color.red||0)},${Math.round(c.color.green||0)},${Math.round(c.color.blue||0)})`,
          fraction: (c.pixelFraction * 100).toFixed(0) + "%"
        }))
      };
    }
  },
];

module.exports = { AI_TOOL_DEFS };
