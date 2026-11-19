import { isIP } from 'node:net'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

export interface TestDatabaseTarget {
  connectionString: string
  endpoint: string
  host: string
  port: string
  database: string
  user: string
  dbPassword: string
}

const allowedParameters = [
  'schema',
  'connection_limit',
  'pool_timeout',
  'connect_timeout',
  'max_idle_connection_lifetime',
  'max_connection_lifetime',
  'pgbouncer',
  'sslmode',
  'sslaccept',
  'sslcert',
  'application_name',
]
const sslModes = ['disable', 'prefer', 'require', 'verify-ca', 'verify-full']
const localHosts = ['127.0.0.1', 'localhost', '::1']

function parseTestDatabaseTarget(databaseUrl: string | undefined): TestDatabaseTarget {
  try {
    // URL 会折叠点路径，先确认原始路径只有一段。
    const rawDatabase = /^postgres(?:ql)?:\/\/[^/?#]+\/([^/?#]+)(?:\?|$)/i.exec(databaseUrl)?.[1]
    if (!rawDatabase) throw new Error()
    const url = new URL(databaseUrl)
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
    const port = url.port || '5432'
    const database = decodeURIComponent(rawDatabase)
    const user = decodeURIComponent(url.username)
    const dbPassword = decodeURIComponent(url.password)
    const sslMode = url.searchParams.get('sslmode') ?? undefined
    const sslAccept = url.searchParams.get('sslaccept')
    const sslCert = url.searchParams.get('sslcert')
    if (
      databaseUrl.includes('#') ||
      !(
        isIP(host) ||
        /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(host)
      ) ||
      Number(port) < 1 ||
      Number(port) > 65535 ||
      !/^[A-Za-z0-9_][A-Za-z0-9_-]{0,62}$/.test(database) ||
      !user ||
      user.includes('\0') ||
      dbPassword.includes('\0') ||
      (sslMode !== undefined && !sslModes.includes(sslMode)) ||
      (sslAccept !== null && (sslAccept !== 'strict' || sslMode !== 'require')) ||
      (sslCert !== null && (!sslCert || sslCert.includes('\0') || sslAccept !== 'strict'))
    ) {
      throw new Error()
    }

    const parameters = new Set<string>()
    for (const [key, value] of url.searchParams) {
      if (
        !allowedParameters.includes(key) ||
        parameters.has(key) ||
        (key === 'schema' && value !== 'public')
      ) {
        throw new Error()
      }
      parameters.add(key)
    }

    url.hostname = url.hostname.toLowerCase()
    url.port = port
    url.pathname = `/${database}`
    const endpoint = `${url.host}${url.pathname}`
    return { connectionString: url.href, endpoint, host, port, database, user, dbPassword }
  } catch {
    // URL 解析异常可能包含带凭证的原始输入。
    throw new Error('测试数据库连接配置无效或不受支持')
  }
}

export async function loadTestDatabaseTarget(
  operation: string,
  client: 'pg' | 'prisma-cli' = 'pg'
): Promise<TestDatabaseTarget> {
  // .env.test 只提供默认值；继承的连接串仍须经过同一校验。
  dotenv.config({ path: fileURLToPath(new URL('../.env.test', import.meta.url)), quiet: true })
  const target = parseTestDatabaseTarget(process.env.DATABASE_URL)
  if (client === 'prisma-cli') {
    const sslMode = new URL(target.connectionString).searchParams.get('sslmode')
    if (sslMode === 'verify-ca' || sslMode === 'verify-full') {
      throw new Error('Prisma CLI 不支持该 TLS 校验模式，请使用 sslmode=require&sslaccept=strict')
    }
  } else {
    target.connectionString = testDatabasePgUrl(target.connectionString)
  }
  const { host, port, database, endpoint } = target
  if (!localHosts.includes(host) || port !== '5432' || database !== 'huangshifu_wiki_test') {
    await confirmUnexpectedTarget(endpoint, operation)
  }
  process.env.DATABASE_URL = target.connectionString
  return target
}

export function testDatabasePgUrl(connectionString: string): string {
  const url = new URL(connectionString)
  if (url.searchParams.get('sslaccept') !== 'strict') return connectionString

  // Prisma 的 sslcert 是 CA 证书；pg 和 libpq 用 sslrootcert 表达相同用途。
  const ca = url.searchParams.get('sslcert')
  if (ca !== null) url.searchParams.set('sslrootcert', ca)
  url.searchParams.set('sslmode', 'verify-full')
  url.searchParams.delete('sslaccept')
  url.searchParams.delete('sslcert')
  return url.href
}

async function confirmUnexpectedTarget(endpoint: string, operation: string) {
  console.error(`${operation}：${endpoint} 未通过测试数据库校验，操作可能修改或清空该库。`)
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new Error('测试数据库目标未通过校验，需要在交互式终端人工确认')
  }

  const confirmation = `CONFIRM ${endpoint}`
  const line = createInterface({ input: process.stdin, output: process.stderr })
  const abort = new AbortController()
  line.once('close', () => abort.abort())
  line.once('SIGINT', () => abort.abort())
  try {
    const answer = await line.question(`请输入 ${confirmation} 继续：`, { signal: abort.signal })
    if (answer === confirmation) return
  } catch {
    // 终端关闭或中断也视为未确认。
  } finally {
    line.close()
  }
  throw new Error('未确认测试数据库目标')
}

export function testDatabaseChildEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const key of ['PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS']) delete env[key]
  return env
}
