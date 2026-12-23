import 'server-only';

export interface InviteLinkBuilder {
  buildInviteLink(roomUrl: string): string;
}

/**
 * Direct implementation that builds an invitation link from the server-only room URL.
 */
export class DirectInviteLinkBuilder implements InviteLinkBuilder {
  buildInviteLink(roomUrl: string): string {
    if (!roomUrl || typeof roomUrl !== 'string') {
      throw new Error('Room URL is required to build invite link');
    }
    return roomUrl.trim();
  }
}

export const inviteLinkBuilder: InviteLinkBuilder = new DirectInviteLinkBuilder();
