import { Module, OnModuleInit } from '@nestjs/common';
import { QueueService } from './common/queue/queue.service';
import { AppModule } from './app.module';

@Module({
  imports: [AppModule],
})
export class WorkerModule implements OnModuleInit {
  constructor(private readonly queue: QueueService) {}

  onModuleInit(): void {
    this.queue.startWorkers();
  }
}
