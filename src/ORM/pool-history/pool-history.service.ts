import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { poolMetrics } from '../../services/pool-metrics.util';
import { PoolHistoryEntity } from './pool-history.entity';

export type HistoryRange = '24h' | '7d' | '30d' | 'all';

export interface PoolHistorySeriesPoint {
    label: string;
    hashrate: number;
    activeWorkers: number;
    acceptedCount: number;
    shares: number;
}

export interface PoolHistoryTotals {
    totalHashes: number;
    totalDifficulty: number;
    totalAcceptedShares: number;
    totalRejectedShares: number;
    acceptanceRatePercent: number;
    sharesPerMinute: number;
    peakWorkers: number;
    since: string | null;
}

export interface PoolHistoryResponse {
    range: HistoryRange;
    totals: PoolHistoryTotals;
    series: PoolHistorySeriesPoint[];
}

const HASHES_PER_SHARE = 4294967296;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

@Injectable()
export class PoolHistoryService {
    private lastSnapshotRejected = 0;

    constructor(
        @InjectRepository(PoolHistoryEntity)
        private readonly poolHistoryRepository: Repository<PoolHistoryEntity>,
        private readonly dataSource: DataSource,
    ) {}

    public normalizeRange(raw?: string): HistoryRange {
        const normalized = (raw ?? '24h').toLowerCase().trim();
        if (normalized === '7d' || normalized === '30d' || normalized === 'all') {
            return normalized;
        }
        return '24h';
    }

    /**
     * Rolls up 10-minute slots from `client_statistics_entity` into hourly `pool_history_entity`
     * rows before 24h cleanup deletes raw slots. Safe to call repeatedly (idempotent MAX merge).
     */
    public async rollupFromStatistics(currentActiveWorkers = 0): Promise<void> {
        const rows: Array<{
            hourTimestamp: number;
            shares: number;
            acceptedCount: number;
            workers: number;
        }> = await this.dataSource.query(`
            SELECT
                (CAST(time / ${HOUR_MS} AS INTEGER) * ${HOUR_MS}) AS hourTimestamp,
                COALESCE(SUM(shares), 0) AS shares,
                COALESCE(SUM(acceptedCount), 0) AS acceptedCount,
                COUNT(DISTINCT sessionId) AS workers
            FROM client_statistics_entity
            GROUP BY hourTimestamp
        `);

        const nowHour = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
        const snap = poolMetrics.getSnapshot();
        const totalRejectedSinceBoot =
            snap.sharesRejected.stale +
            snap.sharesRejected.duplicate +
            snap.sharesRejected.low_diff +
            snap.sharesRejected.invalid;
        const rejectedDelta = Math.max(0, totalRejectedSinceBoot - this.lastSnapshotRejected);
        this.lastSnapshotRejected = totalRejectedSinceBoot;

        for (const row of rows) {
            const hourTs = Number(row.hourTimestamp);
            if (!Number.isFinite(hourTs) || hourTs <= 0) {
                continue;
            }
            const shares = Number(row.shares) || 0;
            const accepted = Math.max(0, Math.round(Number(row.acceptedCount) || 0));
            const workers = Math.max(0, Math.round(Number(row.workers) || 0));
            const avgHashrate = (shares * HASHES_PER_SHARE) / 3600;
            const extraWorkers = hourTs === nowHour ? Math.max(workers, currentActiveWorkers) : workers;

            await this.dataSource.query(
                `INSERT INTO pool_history_entity (hourTimestamp, shares, acceptedCount, rejectedCount, peakWorkers, avgHashrate)
                 VALUES (?, ?, ?, 0, ?, ?)
                 ON CONFLICT(hourTimestamp) DO UPDATE SET
                   shares = MAX(shares, excluded.shares),
                   acceptedCount = MAX(acceptedCount, excluded.acceptedCount),
                   peakWorkers = MAX(peakWorkers, excluded.peakWorkers),
                   avgHashrate = MAX(avgHashrate, excluded.avgHashrate)`,
                [hourTs, shares, accepted, extraWorkers, avgHashrate],
            );
        }

        if (currentActiveWorkers > 0 || rejectedDelta > 0) {
            await this.dataSource.query(
                `INSERT INTO pool_history_entity (hourTimestamp, shares, acceptedCount, rejectedCount, peakWorkers, avgHashrate)
                 VALUES (?, 0, 0, ?, ?, 0)
                 ON CONFLICT(hourTimestamp) DO UPDATE SET
                   rejectedCount = rejectedCount + excluded.rejectedCount,
                   peakWorkers = MAX(peakWorkers, excluded.peakWorkers)`,
                [nowHour, rejectedDelta, Math.max(0, currentActiveWorkers)],
            );
        }
    }

    public async getHistory(rawRange?: string): Promise<PoolHistoryResponse> {
        const range = this.normalizeRange(rawRange);
        const now = Date.now();

        const [totalsRow, recentRow] = await Promise.all([
            this.dataSource.query(`
                SELECT
                    COALESCE(SUM(shares), 0) AS totalDifficulty,
                    COALESCE(SUM(acceptedCount), 0) AS totalAccepted,
                    COALESCE(SUM(rejectedCount), 0) AS totalRejected,
                    COALESCE(MAX(peakWorkers), 0) AS peakWorkers,
                    MIN(hourTimestamp) AS firstTs
                FROM pool_history_entity
            `),
            this.dataSource.query(
                `SELECT
                    COALESCE(SUM(acceptedCount), 0) AS recentAccepted
                 FROM client_statistics_entity
                 WHERE time >= ?`,
                [now - HOUR_MS],
            ),
        ]);

        const agg = totalsRow?.[0] ?? {};
        const snap = poolMetrics.getSnapshot();
        const liveRejected =
            snap.sharesRejected.stale +
            snap.sharesRejected.duplicate +
            snap.sharesRejected.low_diff +
            snap.sharesRejected.invalid;
        const pendingRejected = Math.max(0, liveRejected - this.lastSnapshotRejected);

        const totalDifficulty = Number(agg.totalDifficulty) || 0;
        const totalAcceptedShares = Math.max(Number(agg.totalAccepted) || 0, snap.sharesAcceptedTotal);
        const totalRejectedShares = (Number(agg.totalRejected) || 0) + pendingRejected;
        const totalEvaluated = totalAcceptedShares + totalRejectedShares;
        const acceptanceRatePercent =
            totalEvaluated > 0
                ? Number(((totalAcceptedShares / totalEvaluated) * 100).toFixed(2))
                : 100;

        const recentAccepted = Number(recentRow?.[0]?.recentAccepted) || 0;
        const sharesPerMinute = Number((recentAccepted / 60).toFixed(2));

        const totals: PoolHistoryTotals = {
            totalHashes: totalDifficulty * HASHES_PER_SHARE,
            totalDifficulty,
            totalAcceptedShares,
            totalRejectedShares,
            acceptanceRatePercent,
            sharesPerMinute,
            peakWorkers: Number(agg.peakWorkers) || 0,
            since: agg.firstTs ? new Date(Number(agg.firstTs)).toISOString() : null,
        };

        const series =
            range === '24h'
                ? await this.get24hSeries(now)
                : await this.getRollupSeries(range, now);

        return { range, totals, series };
    }

    private async get24hSeries(now: number): Promise<PoolHistorySeriesPoint[]> {
        const since = now - DAY_MS;
        const rows: Array<{
            time: number;
            shares: number;
            acceptedCount: number;
            workers: number;
        }> = await this.dataSource.query(
            `SELECT
                time,
                COALESCE(SUM(shares), 0) AS shares,
                COALESCE(SUM(acceptedCount), 0) AS acceptedCount,
                COUNT(DISTINCT sessionId) AS workers
             FROM client_statistics_entity
             WHERE time >= ?
             GROUP BY time
             ORDER BY time ASC
             LIMIT 144`,
            [since],
        );

        const mapped = rows.map((r) => {
            const shares = Number(r.shares) || 0;
            return {
                label: new Date(Number(r.time)).toISOString(),
                hashrate: Math.round((shares * HASHES_PER_SHARE) / 600),
                activeWorkers: Number(r.workers) || 0,
                acceptedCount: Number(r.acceptedCount) || 0,
                shares,
            };
        });

        return mapped.length > 1 ? mapped.slice(0, -1) : mapped;
    }

    private async getRollupSeries(range: Exclude<HistoryRange, '24h'>, now: number): Promise<PoolHistorySeriesPoint[]> {
        const since =
            range === '7d'
                ? now - 7 * DAY_MS
                : range === '30d'
                    ? now - 30 * DAY_MS
                    : 0;

        const rows = await this.poolHistoryRepository
            .createQueryBuilder('h')
            .where('h.hourTimestamp >= :since', { since })
            .orderBy('h.hourTimestamp', 'ASC')
            .getMany();

        return rows.map((r) => ({
            label: new Date(r.hourTimestamp).toISOString(),
            hashrate: Math.round(Number(r.avgHashrate) || 0),
            activeWorkers: Number(r.peakWorkers) || 0,
            acceptedCount: Number(r.acceptedCount) || 0,
            shares: Number(r.shares) || 0,
        }));
    }
}
