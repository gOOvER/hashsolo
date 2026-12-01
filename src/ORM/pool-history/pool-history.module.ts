import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PoolHistoryEntity } from './pool-history.entity';
import { PoolHistoryService } from './pool-history.service';

@Module({
    imports: [TypeOrmModule.forFeature([PoolHistoryEntity])],
    providers: [PoolHistoryService],
    exports: [PoolHistoryService],
})
export class PoolHistoryModule {}
