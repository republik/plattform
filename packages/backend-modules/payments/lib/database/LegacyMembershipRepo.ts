import { PgDb } from 'pogi'

export type LegacyMembership = {
  id: string
  userId: string
  typeName: string
  /** Stripe subscription id (MONTHLY_ABO only) */
  subscriptionId: string | null
  renew: boolean
}

export type LegacyCancellation = {
  category: string
  reason: string
}

/**
 * Narrow access to the legacy membership tables (public schema, owned by
 * republik-crowdfundings), for upgrading legacy memberships.
 */
export class LegacyMembershipRepo {
  constructor(private readonly pgdb: PgDb) {}

  async findActiveMembership(userId: string): Promise<LegacyMembership | null> {
    return this.findOne('m."userId" = :userId AND m.active = true', { userId })
  }

  async findMembership(id: string): Promise<LegacyMembership | null> {
    return this.findOne('m.id = :id', { id })
  }

  /** inactive membership without periods, would be activated when the current one ends */
  async hasDormantMembership(userId: string): Promise<boolean> {
    return this.pgdb.queryOneField(
      `SELECT EXISTS (
        SELECT 1 FROM memberships m
        WHERE m."userId" = :userId
          AND m.active = false
          AND NOT EXISTS (
            SELECT 1 FROM "membershipPeriods" p WHERE p."membershipId" = m.id
          )
      )`,
      { userId },
    )
  }

  async cancel(membershipId: string, cancellation: LegacyCancellation) {
    const tx = await this.pgdb.transactionBegin()
    try {
      await tx.public.memberships.update(
        { id: membershipId },
        { renew: false, updatedAt: new Date() },
      )
      await tx.public.membershipCancellations.insert({
        membershipId,
        ...cancellation,
        suppressConfirmation: true,
        suppressWinback: true,
      })
      await tx.transactionCommit()
    } catch (e) {
      await tx.transactionRollback()
      throw e
    }
  }

  async hasCancellation(
    membershipId: string,
    cancellation: LegacyCancellation,
  ) {
    const found = await this.pgdb.public.membershipCancellations.findFirst({
      membershipId,
      ...cancellation,
      revokedAt: null,
    })
    return !!found
  }

  async revokeCancellation(
    membershipId: string,
    cancellation: LegacyCancellation,
  ) {
    const tx = await this.pgdb.transactionBegin()
    try {
      await tx.public.membershipCancellations.update(
        { membershipId, ...cancellation, revokedAt: null },
        { revokedAt: new Date(), updatedAt: new Date() },
      )
      await tx.public.memberships.update(
        { id: membershipId },
        { renew: true, updatedAt: new Date() },
      )
      await tx.transactionCommit()
    } catch (e) {
      await tx.transactionRollback()
      throw e
    }
  }

  private async findOne(where: string, params: Record<string, string>) {
    const row = await this.pgdb.queryOne(
      `SELECT m.id, m."userId", mt.name AS "typeName", m."subscriptionId", m.renew
      FROM memberships m
      JOIN "membershipTypes" mt ON mt.id = m."membershipTypeId"
      WHERE ${where}
      ORDER BY m."sequenceNumber"
      LIMIT 1`,
      params,
    )
    return (row as LegacyMembership) ?? null
  }
}
