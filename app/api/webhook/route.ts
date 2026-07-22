import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";

const VERIFY_TOKEN = process.env.VERIFY_TOKEN!;
const APP_SECRET = process.env.APP_SECRET!;
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN!;
const GROQ_API_KEY = process.env.GROQ_API_KEY!;

// 1. Verificación del webhook (GET) — Meta llama esto una sola vez al guardar la config
export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get("hub.mode");
    const token = searchParams.get("hub.verify_token");
    const challenge = searchParams.get("hub.challenge");

    if (mode === "subscribe" && token === VERIFY_TOKEN) {
        return new NextResponse(challenge, { status: 200 });
    }
    return new NextResponse("Forbidden", { status: 403 });
}

// 2. Recepción de mensajes (POST)
export async function POST(req: NextRequest) {
    const rawBody = await req.text();

    // Validar firma X-Hub-Signature-256 usando el App Secret
    const signature = req.headers.get("x-hub-signature-256") || "";
    const expected =
        "sha256=" +
        crypto.createHmac("sha256", APP_SECRET).update(rawBody).digest("hex");

    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
        return new NextResponse("Invalid signature", { status: 401 });
    }

    const body = JSON.parse(rawBody);

    if (body.object === "page") {
        for (const entry of body.entry) {
        const event = entry.messaging?.[0];
        if (event?.message?.text) {
            const senderId = event.sender.id;
            const userText = event.message.text;

            const reply = await getGroqReply(userText);
            await sendMessage(senderId, reply);
        }
        }
        return new NextResponse("EVENT_RECEIVED", { status: 200 });
    }

    return new NextResponse("Not Found", { status: 404 });
    }

    async function getGroqReply(userText: string): Promise<string> {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
        },
        body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages: [
            {
            role: "system",
            content:
                "Eres el asistente de LobosDev, un freelance full-stack. Responde de forma breve, cercana y en español, ofreciendo servicios de desarrollo web, móvil, e-commerce y chatbots con IA. Si preguntan por precio, pide detalles del proyecto para cotizar.",
            },
            { role: "user", content: userText },
        ],
        }),
    });
    const data = await res.json();
    return data.choices?.[0]?.message?.content ?? "Disculpa, ¿puedes repetir eso?";
}

async function sendMessage(recipientId: string, text: string) {
    await fetch(
        `https://graph.facebook.com/v25.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`,
        {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            recipient: { id: recipientId },
            message: { text },
        }),
        }
    );
}