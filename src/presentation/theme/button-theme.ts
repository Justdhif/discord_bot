import { ButtonBuilder, ButtonStyle } from 'discord.js';

export function createInteractiveButton(
  customId: string,
  emoji: string,
  label?: string,
): ButtonBuilder {
  const button = new ButtonBuilder()
    .setCustomId(customId)
    .setEmoji(emoji)
    .setStyle(ButtonStyle.Secondary);
  if (label !== undefined) button.setLabel(label);
  return button;
}

export function createLinkButton(url: string, label: string): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(label);
}
