import { IsOptional, IsString, IsInt, Min, Max, IsIn } from 'class-validator';
import { Type } from 'class-transformer';

export class ListSettlementsDto {
  /**
   * @deprecated Use `cursor` for keyset pagination. Offset pagination breaks
   * when new settlements are inserted concurrently. Kept for backward compat.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  /**
   * @deprecated Use `cursor` for keyset pagination. Kept for backward compat.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  /**
   * Opaque cursor token returned as `nextCursor` from a previous response.
   * When provided, keyset pagination is used instead of `page`/`limit`.
   */
  @IsOptional()
  @IsString()
  cursor?: string;

  /**
   * Ordering key for keyset pagination. Defaults to `id`.
   */
  @IsOptional()
  @IsIn(['id', 'createdAt'])
  orderBy?: 'id' | 'createdAt';

  /**
   * Sort direction for keyset pagination. Defaults to `desc`.
   */
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}
