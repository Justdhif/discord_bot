import type { Guild, Invite } from 'discord.js';

interface CachedInvite {
  uses: number;
  inviterId: string | null;
}

export class InviteCache {
  private readonly guildInvites = new Map<string, Map<string, CachedInvite>>();

  async syncGuild(guild: Guild): Promise<void> {
    try {
      const invites = await guild.invites.fetch();
      const map = new Map<string, CachedInvite>();
      for (const invite of invites.values()) {
        map.set(invite.code, {
          uses: invite.uses ?? 0,
          inviterId: invite.inviterId ?? null,
        });
      }
      this.guildInvites.set(guild.id, map);
    } catch {
      // Missing ManageGuild permission or unavailable invites should not crash startup.
    }
  }

  trackCreate(invite: Invite): void {
    if (!invite.guild) return;
    let map = this.guildInvites.get(invite.guild.id);
    if (!map) {
      map = new Map<string, CachedInvite>();
      this.guildInvites.set(invite.guild.id, map);
    }
    map.set(invite.code, {
      uses: invite.uses ?? 0,
      inviterId: invite.inviterId ?? null,
    });
  }

  trackDelete(invite: Invite): void {
    if (!invite.guild) return;
    this.guildInvites.get(invite.guild.id)?.delete(invite.code);
  }

  async resolveUsedInvite(
    guild: Guild,
  ): Promise<{ inviterId: string | null; inviteCode: string | null }> {
    const previous = this.guildInvites.get(guild.id) ?? new Map<string, CachedInvite>();

    try {
      const current = await guild.invites.fetch();
      const nextMap = new Map<string, CachedInvite>();
      let usedInvite: { inviterId: string | null; inviteCode: string | null } = {
        inviterId: null,
        inviteCode: null,
      };

      for (const invite of current.values()) {
        const currentUses = invite.uses ?? 0;
        const oldUses = previous.get(invite.code)?.uses ?? 0;

        nextMap.set(invite.code, {
          uses: currentUses,
          inviterId: invite.inviterId ?? null,
        });

        if (currentUses > oldUses) {
          usedInvite = {
            inviterId: invite.inviterId ?? null,
            inviteCode: invite.code,
          };
        }
      }

      if (!usedInvite.inviteCode) {
        // Single-use invites disappear immediately after being redeemed.
        for (const [code, cached] of previous.entries()) {
          if (!current.has(code) && cached.inviterId) {
            usedInvite = { inviterId: cached.inviterId, inviteCode: code };
            break;
          }
        }
      }

      this.guildInvites.set(guild.id, nextMap);
      return usedInvite;
    } catch {
      return { inviterId: null, inviteCode: null };
    }
  }
}
