import { poolMetrics } from '../../services/pool-metrics.util';
import { PoolHistoryService } from './pool-history.service';

describe('PoolHistoryService', () => {
    beforeEach(() => {
        poolMetrics.resetForTesting();
    });

    it('normalizes supported history ranges with 24h fallback', () => {
        const service = new PoolHistoryService({} as any, {} as any);
        expect(service.normalizeRange('7d')).toBe('7d');
        expect(service.normalizeRange('30d')).toBe('30d');
        expect(service.normalizeRange('ALL')).toBe('all');
        expect(service.normalizeRange('invalid')).toBe('24h');
        expect(service.normalizeRange(undefined)).toBe('24h');
    });

    it('computes totals, acceptance rate, and 24h series cleanly', async () => {
        const now = Date.now();
        const dataSource = {
            query: async (sql: string) => {
                if (sql.includes('AS totalDifficulty')) {
                    return [{ totalDifficulty: 10, totalAccepted: 95, totalRejected: 5, peakWorkers: 4, firstTs: now - 86_400_000 }];
                }
                if (sql.includes('recentAccepted')) {
                    return [{ recentAccepted: 120 }];
                }
                return [
                    { time: now - 1_200_000, shares: 1, acceptedCount: 10, workers: 2 },
                    { time: now - 600_000, shares: 2, acceptedCount: 20, workers: 3 },
                ];
            },
        };
        const service = new PoolHistoryService({} as any, dataSource as any);
        const res = await service.getHistory('24h');

        expect(res.range).toBe('24h');
        expect(res.totals.totalAcceptedShares).toBe(95);
        expect(res.totals.totalRejectedShares).toBe(5);
        expect(res.totals.acceptanceRatePercent).toBe(95);
        expect(res.totals.sharesPerMinute).toBe(2);
        expect(res.totals.peakWorkers).toBe(4);
        expect(res.series).toHaveLength(1);
        expect(res.series[0].activeWorkers).toBe(2);
    });
});
