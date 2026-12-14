import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

/** Argon2id with the library defaults. */
@Injectable()
export class PasswordService {
  private dummyHash?: Promise<string>;

  hash(plain: string): Promise<string> {
    return argon2.hash(plain, { type: argon2.argon2id });
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  /** Burns the same time as a real verify when the email is unknown (no enumeration by timing). */
  async verifyDummy(plain: string): Promise<false> {
    this.dummyHash ??= this.hash('kafala-dummy-password-never-matches-0');
    await this.verify(await this.dummyHash, plain);
    return false;
  }
}
