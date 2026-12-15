import { Module } from '@nestjs/common';
import { NationalitiesController } from './nationalities.controller.js';

@Module({ controllers: [NationalitiesController] })
export class NationalitiesModule {}
