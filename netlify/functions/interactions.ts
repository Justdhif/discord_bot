import {
  type APIInteraction,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
} from 'discord.js';
import { parseAllowedUserIds } from '../../src/application/validation/command-access.js';
import {
  buildDownloaderLyricsModal,
  isDownloaderLyricsAction,
} from '../../src/presentation/helpers/downloader-handler.js';
import {
  resolveInitialHttpAck,
  tryExecuteFastHttpInteraction,
} from '../../src/presentation/http/discord-http-interactions.js';
import {
  signInternalPayload,
  verifyDiscordSignature,
} from '../../src/presentation/http/discord-signature.js';

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
  }

  const publicKey = process.env.DISCORD_PUBLIC_KEY?.trim();
  const discordToken = process.env.DISCORD_TOKEN?.trim();
  if (!publicKey || !discordToken) {
    return Response.json(
      { error: 'Missing DISCORD_PUBLIC_KEY or DISCORD_TOKEN' },
      { status: 500 },
    );
  }

  const rawBody = await req.text();
  const signature = req.headers.get('x-signature-ed25519');
  const timestamp = req.headers.get('x-signature-timestamp');

  if (!verifyDiscordSignature(rawBody, signature, timestamp, publicKey)) {
    return Response.json({ error: 'Invalid request signature' }, { status: 401 });
  }

  const interaction = JSON.parse(rawBody) as APIInteraction;
  if (interaction.type === InteractionType.Ping) {
    return Response.json({ type: InteractionResponseType.Pong });
  }

  const fastResponse = tryExecuteFastHttpInteraction(interaction, {
    allowedUserIds: new Set(parseAllowedUserIds(process.env.BOT_ALLOWED_USER_IDS)),
  });
  if (fastResponse) {
    return Response.json(fastResponse);
  }

  if (
    interaction.type === InteractionType.MessageComponent &&
    isDownloaderLyricsAction(interaction.data?.custom_id ?? '')
  ) {
    const modalJson = (await buildDownloaderLyricsModal(interaction.data.custom_id)).toJSON();
    return Response.json({
      type: InteractionResponseType.Modal,
      data: {
        custom_id: modalJson.custom_id,
        title: modalJson.title,
        components: modalJson.components,
      },
    });
  }

  const internalTimestamp = Math.floor(Date.now() / 1000).toString();
  const internalSignature = signInternalPayload(internalTimestamp, rawBody, discordToken);
  const workerUrl = new URL('/.netlify/functions/interactions-worker-background', req.url);

  const workerResponse = await fetch(workerUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-timestamp': internalTimestamp,
      'x-internal-signature': internalSignature,
    },
    body: rawBody,
  });

  if (!workerResponse.ok) {
    return Response.json({
      type: InteractionResponseType.ChannelMessageWithSource,
      data: {
        content: 'Gagal memicu worker interaksi di server Netlify.',
        flags: MessageFlags.Ephemeral,
      },
    });
  }

  return Response.json(resolveInitialHttpAck(interaction));
}
