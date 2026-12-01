import { Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { ClientStatisticsService } from '../ORM/client-statistics/client-statistics.service';
import { ClientService } from '../ORM/client/client.service';
import { PoolHistoryService } from '../ORM/pool-history/pool-history.service';
import { RpcBlockService } from '../ORM/rpc-block/rpc-block.service';

@Injectable()
export class AppService implements OnModuleInit, OnModuleDestroy {

    private maintenanceTimers: NodeJS.Timeout[] = [];

    constructor(
        private readonly clientStatisticsService: ClientStatisticsService,
        private readonly clientService: ClientService,
        private readonly dataSource: DataSource,
        private readonly rpcBlockService: RpcBlockService,
        @Optional() private readonly poolHistoryService?: PoolHistoryService,
    ) {

    }

    async onModuleInit() {
        // if (process.env.NODE_APP_INSTANCE == '0') {
        //     await this.dataSource.query(`VACUUM;`);
        // }

        //https://phiresky.github.io/blog/2020/sqlite-performance-tuning/
        // //500 MB DB cache
        // await this.dataSource.query(`PRAGMA cache_size = -500000;`);
        //Normal is still completely corruption safe in WAL mode, and means only WAL checkpoints have to wait for FSYNC. 
        await this.dataSource.query(`PRAGMA synchronous = NORMAL;`);
        // //6Gb
        // await this.dataSource.query(`PRAGMA mmap_size = 6000000000;`);

        if (process.env.NODE_APP_INSTANCE == null || process.env.NODE_APP_INSTANCE == '0') {

            // Clear stale active client sessions left behind by a previous process/container restart.
            await this.clientService.deleteAll();
            await this.rollupHistorySafe();

            this.maintenanceTimers.push(
                setInterval(async () => {
                    await this.rollupHistorySafe();
                }, 1000 * 60 * 5),
                setInterval(async () => {
                    await this.deleteOldStatistics();
                }, 1000 * 60 * 60),
                setInterval(async () => {
                    console.log('Killing dead clients');
                    await this.clientService.killDeadClients();
                }, 1000 * 60),
                setInterval(async () => {
                    console.log('Deleting Old Blocks');
                    await this.rpcBlockService.deleteOldBlocks();
                }, 1000 * 60 * 60 * 24)
            );
        }

    }

    onModuleDestroy(): void {
        for (const timer of this.maintenanceTimers) {
            clearInterval(timer);
        }
        this.maintenanceTimers = [];
    }

    private async rollupHistorySafe() {
        if (!this.poolHistoryService) {
            return;
        }
        try {
            const userAgents = await this.clientService.getUserAgents();
            const activeWorkers = userAgents.reduce((acc, ua) => acc + (parseInt(ua.count, 10) || 0), 0);
            await this.poolHistoryService.rollupFromStatistics(activeWorkers);
        } catch (err: any) {
            console.error('Failed to roll up pool history:', err?.message ?? err);
        }
    }

    private async deleteOldStatistics() {
        console.log('Deleting statistics');
        await this.rollupHistorySafe();

        const deletedStatistics = await this.clientStatisticsService.deleteOldStatistics();
        console.log(`Deleted ${deletedStatistics.affected} old statistics`);
        const deletedClients = await this.clientService.deleteOldClients();
        console.log(`Deleted ${deletedClients.affected} old clients`);
        await this.dataSource.query('PRAGMA optimize;');
        await this.dataSource.query('PRAGMA wal_checkpoint(TRUNCATE);');

    }


}