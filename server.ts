import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const CATEGORIES = [
  'इलेक्ट्रीशियन',
  'प्लंबर',
  'डिलीवरी',
  'दुकान हेल्पर',
  'लोडर',
  'ड्राइवर',
  'सफाई / पेंटिंग',
] as const;

function getGenAI(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY सेट नहीं है। कृपया Settings > Secrets में API कुंजी जांचें।');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // 1. Voice AI Job Intent Extraction
  app.post('/api/ai/voice-job-intent', async (req, res) => {
    try {
      const { transcript, audioBase64, mimeType } = req.body as {
        transcript?: string;
        audioBase64?: string;
        mimeType?: string;
      };

      const ai = getGenAI();
      let spokenText = (transcript ?? '').trim();

      if (!spokenText && audioBase64) {
        const audioPart = {
          inlineData: {
            mimeType: mimeType || 'audio/webm',
            data: audioBase64,
          },
        };
        const transcriptionResp = await ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              audioPart,
              {
                text: 'Transcribe this spoken Hindi or Hinglish audio accurately in Devanagari Hindi script. Return only the spoken text.',
              },
            ],
          },
        });
        spokenText = (transcriptionResp.text ?? '').trim();
      }

      if (!spokenText) {
        return res.status(400).json({
          error: 'आवाज़ स्पष्ट सुनाई नहीं दी। कृपया फिर से बोलकर प्रयास करें।',
        });
      }

      const intentResp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `User spoken request in Hindi/Hinglish: "${spokenText}"

Available KaamMitra job categories:
${CATEGORIES.join(', ')}

Extract the worker's intended job category and helpful keywords.`,
        config: {
          systemInstruction:
            'You are KaamMitra Voice AI assistant for small-town Indian workers. Always respond with valid JSON matching the schema. Map electricity/bijli/wire/fan to "इलेक्ट्रीशियन", pipe/nal/water/tanki to "प्लंबर", courier/parcel/bike/delivery to "डिलीवरी", dukan/kirana/shop/helper to "दुकान हेल्पर", saman/truck/loading/majdoor to "लोडर", gadi/tempo/tractor/driver to "ड्राइवर", paint/safai/putai to "सफाई / पेंटिंग". If unclear, return "सभी". Write replyHindi in warm, simple Devanagari Hindi.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              category: {
                type: Type.STRING,
                description: 'Matching job category in Hindi or "सभी"',
              },
              keywords: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Search keywords extracted from the speech',
              },
              replyHindi: {
                type: Type.STRING,
                description: 'Short friendly confirmation message in Devanagari Hindi',
              },
            },
            required: ['category', 'keywords', 'replyHindi'],
          },
        },
      });

      const parsed = JSON.parse((intentResp.text ?? '{}').trim());
      return res.json({
        transcript: spokenText,
        category: parsed.category || 'सभी',
        keywords: Array.isArray(parsed.keywords) ? parsed.keywords : [],
        replyHindi:
          parsed.replyHindi || `आपके लिए "${spokenText}" से जुड़े काम दिखाए जा रहे हैं।`,
      });
    } catch (error) {
      console.error('Voice Intent Error:', error);
      const message =
        error instanceof Error
          ? error.message
          : 'आवाज़ समझने में समस्या आई। कृपया पुनः प्रयास करें।';
      return res.status(500).json({ error: message });
    }
  });

  // 2. AI Snap-to-Post (Gemini Vision)
  app.post('/api/ai/snap-to-post', async (req, res) => {
    try {
      const { imageBase64, mimeType, cityArea } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        cityArea?: string;
      };

      if (!imageBase64) {
        return res.status(400).json({ error: 'कृपया काम की फोटो चुनें या खींचें।' });
      }

      const ai = getGenAI();
      const imagePart = {
        inlineData: {
          mimeType: mimeType || 'image/jpeg',
          data: imageBase64,
        },
      };

      const promptText = `Analyze this photo uploaded by a small-town Indian shopkeeper or homeowner in ${cityArea || 'a small Indian town'}.
Generate a clear, practical hyper-local job posting in simple Devanagari Hindi so local workers can understand immediately.
Choose category strictly from: ${CATEGORIES.join(', ')}.
Estimate realistic hours (1 to 10) and fair small-town Indian daily/task wage in Rupees (between 200 and 1500).`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts: [imagePart, { text: promptText }] },
        config: {
          systemInstruction:
            'You are KaamMitra AI Snap-to-Post assistant. Return concise, practical Devanagari Hindi job fields suitable for Tier-2/Tier-3 Indian towns.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: {
                type: Type.STRING,
                description: 'Short clear Hindi job title (max 80 chars)',
              },
              category: {
                type: Type.STRING,
                description: 'One of the predefined Hindi worker categories',
              },
              estimatedHours: {
                type: Type.INTEGER,
                description: 'Estimated work duration in hours (1-12)',
              },
              payRupees: {
                type: Type.INTEGER,
                description: 'Fair local market wage in INR (e.g. 450, 500, 700)',
              },
              payUnit: {
                type: Type.STRING,
                description: 'One of "दिन", "घंटा", or "काम"',
              },
              description: {
                type: Type.STRING,
                description: 'Simple 1-2 line Hindi description of the work seen in the photo',
              },
              isUrgent: {
                type: Type.BOOLEAN,
                description: 'Whether the issue looks urgent (e.g. leaking pipe, sparking wire)',
              },
            },
            required: [
              'title',
              'category',
              'estimatedHours',
              'payRupees',
              'payUnit',
              'description',
              'isUrgent',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const validCategory = CATEGORIES.includes(parsed.category)
        ? parsed.category
        : 'दुकान हेल्पर';
      const validPayUnit = ['दिन', 'घंटा', 'काम'].includes(parsed.payUnit)
        ? parsed.payUnit
        : 'काम';

      return res.json({
        title: String(parsed.title || 'लोकल मरम्मत / सहायता काम').slice(0, 110),
        category: validCategory,
        estimatedHours: Math.max(1, Math.min(24, Number(parsed.estimatedHours) || 3)),
        payRupees: Math.max(100, Math.min(25000, Math.round(Number(parsed.payRupees) || 500))),
        payUnit: validPayUnit,
        description: String(parsed.description || '').slice(0, 380),
        isUrgent: Boolean(parsed.isUrgent),
      });
    } catch (error) {
      console.error('Snap-to-Post Error:', error);
      const message =
        error instanceof Error
          ? error.message
          : 'फोटो पढ़ने में दिक्कत आई। कृपया दूसरी फोटो डालें।';
      return res.status(500).json({ error: message });
    }
  });

  // 3. Reverse Geocoding for Phone GPS Coordinates
  app.get('/api/location/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return res.status(400).json({ error: 'अमान्य GPS निर्देशांक।' });
    }

    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&accept-language=hi,en`;
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'KaamMitra-App/1.0',
        },
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) {
        return res.json({ areaName: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
      }
      const data = (await response.json()) as {
        address?: {
          suburb?: string;
          neighbourhood?: string;
          road?: string;
          village?: string;
          town?: string;
          city?: string;
          state_district?: string;
          state?: string;
        };
      };
      const addr = data.address || {};
      const locality =
        addr.suburb || addr.neighbourhood || addr.village || addr.road || '';
      const city = addr.city || addr.town || addr.state_district || '';
      const combined = [locality, city].filter(Boolean).join(', ');
      return res.json({
        areaName: combined || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
      });
    } catch {
      return res.json({ areaName: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    app.get('/sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(__dirname, 'sw.js'));
    });

    app.get('/manifest.json', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(__dirname, 'manifest.json'));
    });

    app.get('/icon-192.png', (_req, res) => {
      res.setHeader('Content-Type', 'image/png');
      res.sendFile(path.join(__dirname, 'icon-192.png'));
    });

    app.get('/icon-512.png', (_req, res) => {
      res.setHeader('Content-Type', 'image/png');
      res.sendFile(path.join(__dirname, 'icon-512.png'));
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KaamMitra server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start KaamMitra server:', err);
  process.exit(1);
});
