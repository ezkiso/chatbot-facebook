import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";

const VERIFY_TOKEN = process.env.VERIFY_TOKEN!;
const APP_SECRET = process.env.APP_SECRET!;
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN!;
const GROQ_API_KEY = process.env.GROQ_API_KEY!;

// Links de portafolio — pon las URLs reales en .env.local
const GITHUB_URL = process.env.GITHUB_URL!;
const ZORONKA_URL = process.env.ZORONKA_URL!;
const MUEBLE_VIVO_URL = process.env.MUEBLE_VIVO_URL!;

// Notificación (CallMeBot para WhatsApp)
const CALLMEBOT_PHONE = process.env.CALLMEBOT_PHONE!;
const CALLMEBOT_API_KEY = process.env.CALLMEBOT_API_KEY!;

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

            const reply = await buildReply(senderId, userText);
            await sendMessage(senderId, reply);
        }
        }
        return new NextResponse("EVENT_RECEIVED", { status: 200 });
    }

    return new NextResponse("Not Found", { status: 404 });
}

// ---------- Lógica de respuestas ----------

const HANDOFF_MESSAGE =
    "Entiendo, te derivo directo con Bastián (fundador de LobosDev) para que te atienda personalmente. Te responde a la brevedad por este mismo chat 🙌";

const HANDOFF_KEYWORDS = [
    "persona",
    "humano",
    "hablar con alguien",
    "hablar con una persona",
    "asesor",
    "representante",
    "dueño",
    "encargado",
    ];

    const PORTFOLIO_KEYWORDS = [
    "trabajo",
    "trabajos",
    "portafolio",
    "portfolio",
    "proyectos",
    "github",
    "que has hecho",
    "qué has hecho",
    "ejemplos",
    "muestrame",
    "muéstrame",
    ];

    const ABOUT_ME_KEYWORDS = [
    "quien eres",
    "quién eres",
    "quien te creo",
    "quién te creó",
    "quien es bastian",
    "quién es bastián",
    "quien esta detras",
    "quién está detrás",
    "quien te desarrollo",
    "cual es tu perfil",
    "cuál es tu perfil",
];

const ABOUT_ME_MESSAGE =
    "Soy Bastián Lobos, desarrollador full-stack freelance en Santiago, Chile. " +
    "Estudié Técnico en Programación y Análisis de Sistemas en AIEP. " +
    "Trabajo principalmente con Next.js, TypeScript, Prisma y bases de datos PostgreSQL (Supabase/Neon), " +
    "desplegando en Vercel. He desarrollado e-commerce con pagos integrados, portales con roles y autenticación, " +
    "y chatbots de IA como este, integrados con WhatsApp/Meta Business API. ¿Quieres ver algunos proyectos?";

function buildPortfolioMessage(): string {
    const links = [
        GITHUB_URL && `GitHub: ${GITHUB_URL}`,
        ZORONKA_URL && `Zoronka: ${ZORONKA_URL}`,
        MUEBLE_VIVO_URL && `Mueble Vivo: ${MUEBLE_VIVO_URL}`,
    ].filter(Boolean);

    return `Claro, aquí tienes algunos de mis proyectos:\n${links.join("\n")}`;
}

function matchesAny(text: string, keywords: string[]): boolean {
    const normalized = text.toLowerCase();
    return keywords.some((kw) => normalized.includes(kw));
}

async function buildReply(senderId: string, userText: string): Promise<string> {
    if (matchesAny(userText, HANDOFF_KEYWORDS)) {
        await notifyEscalation(senderId, userText);
        return HANDOFF_MESSAGE;
    }

    if (matchesAny(userText, ABOUT_ME_KEYWORDS)) {
        return ABOUT_ME_MESSAGE;
    }

    if (matchesAny(userText, PORTFOLIO_KEYWORDS)) {
        return buildPortfolioMessage();
    }

    const reply = await getGroqReply(userText);
    if (reply.includes("[ESCALAR]")) {
        await notifyEscalation(senderId, userText);
        return HANDOFF_MESSAGE;
    }
    return reply;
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
                "Eres el asistente de LobosDev, un freelance full-stack. Responde de forma breve, cercana y en español, ofreciendo servicios de desarrollo web, móvil, e-commerce y chatbots con IA. Si preguntan por precio, pide detalles del proyecto para cotizar. " +
                "Si la pregunta es muy específica de un proyecto ya en curso, un tema legal/contractual, una queja, o algo que no puedes responder con certeza, NO inventes una respuesta: responde únicamente con la palabra [ESCALAR] y nada más.",
            },
            { role: "user", content: userText },
        ],
        }),
    });
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() ?? "[ESCALAR]";
}

// ---------- Notificaciones a Bastián ----------

async function notifyEscalation(senderId: string, userText: string) {
    await notifyWhatsApp(senderId, userText);
}

async function notifyWhatsApp(senderId: string, userText: string) {
    const text = encodeURIComponent(
        `🔔 LobosDev Bot: cliente ${senderId} necesita atención.\nMensaje: "${userText}"`
    );
    await fetch(
        `https://api.callmebot.com/whatsapp.php?phone=${CALLMEBOT_PHONE}&text=${text}&apikey=${CALLMEBOT_API_KEY}`
    );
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