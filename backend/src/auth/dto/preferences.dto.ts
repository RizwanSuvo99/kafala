import { IsIn } from 'class-validator';

export class PreferencesDto {
  @IsIn(['en', 'ar'], { message: 'Choose a language.' })
  language: 'en' | 'ar';
}
