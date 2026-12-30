import "server-only";
import { cookies } from "next/headers";
import { readPageSize, type PageSize } from "@/lib/admin-paging";

/** Rows per page of every admin list, kept in this browser: searching, filtering and coming back later do not lose it. */
export const PAGE_SIZE_COOKIE = "admin-page-size";

export const getAdminPageSize = async (): Promise<PageSize> => readPageSize((await cookies()).get(PAGE_SIZE_COOKIE)?.value);
