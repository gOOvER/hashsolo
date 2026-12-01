import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('pool_history_entity')
export class PoolHistoryEntity {
    @PrimaryColumn({ type: 'integer' })
    hourTimestamp: number;

    @Column({ type: 'real', default: 0 })
    shares: number;

    @Column({ type: 'integer', default: 0 })
    acceptedCount: number;

    @Column({ type: 'integer', default: 0 })
    rejectedCount: number;

    @Column({ type: 'integer', default: 0 })
    peakWorkers: number;

    @Column({ type: 'real', default: 0 })
    avgHashrate: number;
}
