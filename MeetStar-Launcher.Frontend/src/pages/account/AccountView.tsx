import { hasAccountConsent, hasConsent, rememberConsent } from '../../app/consent'
import { agreements } from './accountAgreement'
import Select from '../../components/ui/Select'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale } from '../../i18n/react'
import { errorCodeToKey } from '../../i18n/errorKeys'
import { IpcError } from '../../api/ipc'
import {
  beginEpicSignIn,
  bindPlatform,
  cancelEpicSignIn,
  getAccountBindings,
  getAccountProfile,
  getAccountState,
  getEpicAuthStatus,
  getEula,
  readParadoxAgreement,
  openParadoxAgreement,
  getNewsletterStatus,
  getPlatformStatuses,
  getSteamGames,
  accountUnavailableCode,
  openEpicVerificationPage,
  registerAccount,
  setNewsletterStatus,
  signIn,
  signOut,
  unbindPlatform,
  type AccountPlatform,
  type AccountProfile,
  type AccountState,
  type AccountUnavailableCode,
  type EpicDeviceCode,
  type EulaInfo,
  type PlatformBinding,
  type PlatformStatus,
  type SteamGame,
} from '../../api/account'
import {
  clearAccountCache,
  isAccountCacheStale,
  readAccountCache,
  writeAccountCache,
  type AccountCache,
} from '../../api/accountCache'
import { countryOptions, type CountryOption } from './countries'
import {
  shakeDialog,
  playDialogAction,
  playEnter,
  useChangeTween,
  useInnerDialog,
} from '../../motion'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import EulaDocument from '../../components/EulaDocument'
import { avatarEmail } from '../../account/avatar'
import Avatar from '../../components/ui/Avatar'
import Icon from '../../components/ui/Icon'
import Checkbox from '../../components/ui/Checkbox'
import IconButton from '../../components/ui/IconButton'
import ModalDialog from '../../components/ui/ModalDialog'
import Btn from '../../components/ui/Btn'
import { notify } from '../../components/ui/toast'
import './AccountView.css'

interface AccountViewProps {
  restoring: boolean
  open: boolean
  unavailableCode: AccountUnavailableCode | null
  onClose: () => void
  onChanged: (state: AccountState | null) => void
}

/**
 * 账户抽屉：登录/注册/绑定平台/订阅/法务文档。
 * 视觉类名沿用全局样式（drawer/row/form 系列）。
 */
const PLATFORM_LABELS: Record<AccountPlatform, string> = {
  steam: 'Steam',
  epic: 'Epic Games',
}

const PLATFORM_GLYPHS: Record<AccountPlatform, string> = {
  steam: 'brand-steam',
  epic: 'device-gamepad-2',
}

const EPIC_POLL_INTERVAL = 2500

export default function AccountView({
  restoring,
  open,
  unavailableCode,
  onClose,
  onChanged,
}: AccountViewProps) {
  const { t, locale } = useLocale()

  /** 国家/地区选项：名称与排序都交给 Intl，跟随当前界面语言 */
  const countryList = useMemo<CountryOption[]>(() => countryOptions(locale), [locale])

  const panelRef = useRef<HTMLElement>(null)

  const [ready, setReady] = useState(false)
  const [refreshUnavailable, setRefreshUnavailable] = useState<AccountUnavailableCode | null>(null)
  const unavailable = errorCodeToKey(unavailableCode ?? refreshUnavailable ?? undefined)
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState<{
    action: 'signOut' | AccountPlatform
    visible: boolean
  }>({ action: 'signOut', visible: false })
  const actionMark = useRef<HTMLSpanElement>(null)
  const confirmTrigger = useRef<HTMLButtonElement>(null)
  const [signedIn, setSignedIn] = useState(false)
  const [profile, setProfile] = useState<AccountProfile | null>(null)
  const [bindings, setBindings] = useState<PlatformBinding[]>([])
  const [platformStatuses, setPlatformStatuses] = useState<Record<string, PlatformStatus>>({})
  const [newsletter, setNewsletter] = useState(false)
  const [steamGames, setSteamGames] = useState<SteamGame[]>([])
  const [selectedSteamAppId, setSelectedSteamAppId] = useState<number | null>(null)
  const [rememberedEmail, setRememberedEmail] = useState<string | null>(null)
  /** 缓存时刻：有的话页面头部显示「数据缓存于 x 前」，回源后刷新 */
  const cachedAtRef = useRef<number | null>(null)

  const [tab, setTab] = useState<'signIn' | 'register'>('signIn')
  const content = unavailable ?? (!ready ? 'loading' : signedIn ? 'profile' : 'credentials')
  const contentRef = useChangeTween<HTMLDivElement>(content, (el) => playEnter(el, 'page'))
  const formRef = useChangeTween<HTMLFormElement>(tab, (el) => playEnter(el, 'page'))
  const [eula, setEula] = useState<EulaInfo | null>(null)
  const [eulaVisible, setEulaVisible] = useState(false)
  const [isEulaLoading, setEulaLoading] = useState(false)
  const loadEulaRef = useRef<(() => Promise<EulaInfo>) | null>(null)

  /** 本机 Steam 库里识别到的游戏；多于一次时让用户选 */
  const [epicCode, setEpicCode] = useState<EpicDeviceCode | null>(null)
  const [epicDialogVisible, setEpicDialogVisible] = useState(false)
  const [epicMessage, setEpicMessage] = useState<string | null>(null)
  const epicTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // 内层弹窗出入场：关闭时 GSAP 播完补间才真正卸载（keep 相位）
  const agreementButtonRef = useRef<HTMLButtonElement>(null)
  const readerRef = useRef<HTMLDivElement>(null)
  const eulaPresence = useInnerDialog(eulaVisible)
  const epicPresence = useInnerDialog(epicDialogVisible)

  const [agreed, setAgreed] = useState(() => hasConsent('account'))
  const [initialAcceptance] = useState(hasAccountConsent)
  const acceptedRef = useRef(initialAcceptance)
  const [platformAgreed, setPlatformAgreed] = useState(false)
  const [platformTerms, setPlatformTerms] = useState<EulaInfo | null>(null)
  const [original, setOriginal] = useState<EulaInfo | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  const [openFailed, setOpenFailed] = useState(false)
  const [termsFailed, setTermsFailed] = useState(false)
  const canSubmit = agreed && platformAgreed && !!platformTerms
  const [loginEmail, setLoginEmail] = useState('')
  const [isPasswordVisible, setPasswordVisible] = useState(false)
  const [loginPassword, setLoginPassword] = useState('')
  const [loginRemember, setLoginRemember] = useState(true)

  const [regEmail, setRegEmail] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [regConfirm, setRegConfirm] = useState('')
  const [regCountry, setRegCountry] = useState('CN')
  const [regBirth, setRegBirth] = useState('')
  const [regMarketing, setRegMarketing] = useState(false)

  const profileEmail = profile?.email || rememberedEmail
  const displayName = profile?.displayName || profileEmail || t('account.fallbackName')
  const avatarLetter = displayName.trim().charAt(0).toUpperCase() || 'P'

  const errorRef = useRef<HTMLSpanElement>(null)
  const registerError = (() => {
    if (regConfirm !== '' && regPassword !== regConfirm) {
      return t('account.errors.passwordMismatch')
    }
    if (regPassword !== '' && regPassword.length < 8) {
      return t('account.errors.passwordTooShort')
    }
    return ''
  })()

  const canRegister =
    regEmail.trim() !== '' &&
    regPassword !== '' &&
    regCountry.trim() !== '' &&
    regBirth !== '' &&
    registerError === ''
  const invalid = !!registerError
  useEffect(() => {
    if (invalid && errorRef.current) return shakeDialog(errorRef.current)
  }, [invalid])

  function stopEpicPolling() {
    if (epicTimerRef.current !== null) {
      clearInterval(epicTimerRef.current)
      epicTimerRef.current = null
    }
  }

  async function closeEpicDialog() {
    setEpicDialogVisible((visible) => {
      if (!visible) {
        stopEpicPolling()
        return visible
      }
      return visible
    })
    stopEpicPolling()
    setEpicDialogVisible(false)
    // 用户主动关窗：撤销后台轮询，避免留下一个还会突然绑定成功的任务
    await cancelEpicSignIn().catch(() => undefined)
  }

  useEffect(() => {
    setPasswordVisible(false)
  }, [open, content, tab])

  useEffect(() => {
    setConfirmation((current) => (current.visible ? { ...current, visible: false } : current))
    setEulaLoading(false)
    setEulaVisible(false)
    setOriginal(null)
    setReadFailed(false)
    setOpenFailed(false)
    setPlatformTerms(null)
    setPlatformAgreed(false)
    setTermsFailed(false)
    if (!open || (content !== 'profile' && content !== 'credentials')) return

    // 每次打开账户页重新读取协议，本次打开期间复用预加载结果。
    let request: Promise<EulaInfo> | undefined
    function loadEula(): Promise<EulaInfo> {
      request ??= getEula()
        .then((info) => {
          if (!info.body?.trim() || /^https?:\/\/\S+$/i.test(info.body.trim()))
            throw new Error('EMPTY_EULA')
          return info
        })
        .catch((error: unknown) => {
          request = undefined
          throw error
        })
      return request
    }

    loadEulaRef.current = loadEula
    // 抽屉关闭或账号状态改变后丢弃上一轮请求。
    void loadEula().then(
      (info) => {
        if (loadEulaRef.current === loadEula) setPlatformTerms(info)
      },
      () => {
        if (loadEulaRef.current === loadEula) setTermsFailed(true)
      },
    )
    return () => {
      loadEulaRef.current = null
    }
  }, [open, content])

  useEffect(() => {
    if (eulaVisible) readerRef.current?.focus()
    else if (open && eulaPresence.keeping)
      agreementButtonRef.current?.focus({ preventScroll: true })
  }, [eulaVisible, eulaPresence.keeping, open])

  /** Esc 分层：内层弹窗（EULA / Epic 设备码）开着时先关内层 */
  useEffect(() => {
    if (!open || confirmation.visible) return
    function onKeydown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.stopPropagation()
      if (eulaVisible) {
        setEulaVisible(false)
      } else if (epicDialogVisible) {
        void closeEpicDialog()
      } else {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeydown)
    return () => window.removeEventListener('keydown', onKeydown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, eulaVisible, epicDialogVisible, confirmation.visible, onClose])

  // 开页流程：有缓存先渲染缓存（零网络请求），过期或没有缓存才回源
  useEffect(() => {
    if (!open) {
      setAgreed(acceptedRef.current || hasConsent('account'))
      return
    }
    if (restoring) return
    void initialize()
    panelRef.current?.focus()
    return () => {
      stopEpicPolling()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, restoring])

  function toastError(error: unknown) {
    notify(accountErrorMessage(error), { dismissible: true })
  }

  function accountErrorMessage(error: unknown): string {
    if (!(error instanceof IpcError)) return t('error.actionFailed')
    switch (error.code) {
      case 'ACCOUNT_NOT_CONFIGURED':
        return t('error.accountNotConfigured')
      case 'ACCOUNT_UNAVAILABLE':
        return t('account.errors.unavailable')
      case 'ACCOUNT_INVALID_CREDENTIALS':
        return t('account.errors.invalidCredentials')
      case 'ACCOUNT_SESSION_EXPIRED':
        return t('account.errors.sessionExpired')
      case 'ACCOUNT_NETWORK':
        return t('account.errors.network')
      case 'ACCOUNT_VERIFICATION_REQUIRED':
        return t('account.errors.verificationRequired')
      case 'ACCOUNT_UNSUPPORTED':
        return error.message || t('account.errors.unsupported')
      case 'ACCOUNT_STORAGE':
        return t('account.errors.storage')
      default:
        return error.message || t('error.actionFailed')
    }
  }

  function emitState(
    overrides: Partial<{
      signedIn: boolean
      profile: AccountProfile | null
      rememberedEmail: string | null
    }> = {},
  ) {
    // 与 persist 同一取舍：null 表示「清空」，只有 undefined 才回落闭包值
    const nextSignedIn = overrides.signedIn === undefined ? signedIn : overrides.signedIn
    const nextProfile = overrides.profile === undefined ? profile : overrides.profile
    const nextEmail =
      overrides.rememberedEmail === undefined ? rememberedEmail : overrides.rememberedEmail
    onChanged({
      signedIn: nextSignedIn,
      userId: nextProfile?.userId ?? null,
      trustLevel: null,
      expiresAt: null,
      provider: null,
      remembered: nextSignedIn,
      rememberedEmail: nextEmail,
    })
  }

  function persist(
    snapshot: Partial<{
      signedIn: boolean
      rememberedEmail: string | null
      profile: AccountProfile | null
      bindings: PlatformBinding[]
      newsletter: boolean | null
      platformStatuses: PlatformStatus[]
      steamGames: SteamGame[]
    }> = {},
  ) {
    // 按 undefined 判缺省：null 是有效值（清空邮箱、未登录时清空资料），
    // 用 ?? 回落会把「显式清空」变成「沿用旧闭包值」
    const nextSignedIn = snapshot.signedIn === undefined ? signedIn : snapshot.signedIn
    writeAccountCache({
      signedIn: nextSignedIn,
      rememberedEmail:
        snapshot.rememberedEmail === undefined ? rememberedEmail : snapshot.rememberedEmail,
      profile: nextSignedIn ? (snapshot.profile === undefined ? profile : snapshot.profile) : null,
      bindings: snapshot.bindings ?? bindings,
      newsletter: nextSignedIn
        ? snapshot.newsletter === undefined
          ? newsletter
          : snapshot.newsletter
        : null,
      platformStatuses: snapshot.platformStatuses ?? Object.values(platformStatuses),
      steamGames: snapshot.steamGames ?? steamGames,
    })
  }

  function hydrate(cache: AccountCache) {
    setSignedIn(cache.signedIn)
    setRememberedEmail(cache.rememberedEmail)
    setProfile(cache.signedIn ? cache.profile : null)
    setBindings(cache.bindings)
    setNewsletter(cache.newsletter === true)
    setPlatformStatuses(Object.fromEntries(cache.platformStatuses.map((s) => [s.platform, s])))
    setSteamGames(cache.steamGames)
    if (cache.steamGames.length > 0) {
      setSelectedSteamAppId((current) => current ?? cache.steamGames[0].appId)
    }
    cachedAtRef.current = cache.savedAt
    emitState({
      signedIn: cache.signedIn,
      profile: cache.signedIn ? cache.profile : null,
      rememberedEmail: cache.rememberedEmail,
    })
  }

  /** 回源读取登录态，已登录时刷新账户信息与缓存。 */
  async function refresh(options: { silent: boolean }) {
    if (!options.silent) {
      setReady(false)
      setRefreshUnavailable(null)
    }

    try {
      const state = await getAccountState()
      setRefreshUnavailable(null)
      setRememberedEmail(state.rememberedEmail)
      setLoginEmail((current) => current || state.rememberedEmail || '')

      if (!state.signedIn) {
        setSignedIn(false)
        dropAccountData()
        setReady(true)
        persist({ signedIn: false, rememberedEmail: state.rememberedEmail })
        return
      }

      setSignedIn(true)
      await loadAccountData(state.rememberedEmail)
      setReady(true)
    } catch (error) {
      setReady(true)
      const code = accountUnavailableCode(error)
      if (code) {
        setRefreshUnavailable(code)
        return
      }
      if (options.silent) {
        // 后台回源失败不打扰用户：缓存里的数据还能看
        return
      }
      toastError(error)
    }
  }

  async function initialize() {
    if (!acceptedRef.current) {
      setReady(true)
      return
    }
    const cache = readAccountCache()
    if (cache) {
      hydrate(cache)
      setReady(true)
      if (!isAccountCacheStale(cache)) return
      await refresh({ silent: true })
      return
    }

    setReady(false)
    await refresh({ silent: false })
  }

  async function loadAccountData(rememberedEmailOverride?: string | null) {
    try {
      const [accountProfile, accountBindings, subscribed, statuses, games] = await Promise.all([
        getAccountProfile(),
        getAccountBindings(),
        getNewsletterStatus(),
        getPlatformStatuses(),
        getSteamGames(),
      ])
      setProfile(accountProfile)
      setBindings(accountBindings)
      setNewsletter(subscribed)
      setPlatformStatuses(Object.fromEntries(statuses.map((item) => [item.platform, item])))
      setSteamGames(games)
      if (rememberedEmailOverride !== undefined) setRememberedEmail(rememberedEmailOverride)
      cachedAtRef.current = Date.now()
      // 先落缓存再广播：标题栏文案吃的是缓存里的资料，顺序反了会先看到「已登录」再补上邮箱。
      // 这里把刚取到的一整套都传进去：setState 不更新本次渲染的闭包变量，
      // 依赖闭包取默认值会把刚拉到的资料又写成空。
      persist({
        signedIn: true,
        profile: accountProfile,
        bindings: accountBindings,
        newsletter: subscribed,
        platformStatuses: statuses,
        steamGames: games,
        ...(rememberedEmailOverride === undefined
          ? {}
          : { rememberedEmail: rememberedEmailOverride }),
      })
      emitState({ signedIn: true, profile: accountProfile })
    } catch (error) {
      // 会话失效要从登录态退回表单，其他错误只提示
      if (error instanceof IpcError && error.code === 'ACCOUNT_SESSION_EXPIRED') {
        setSignedIn(false)
        dropAccountData()
        clearAccountCache()
        notify(t('account.errors.sessionExpired'), { tone: 'error' })
        return
      }
      throw error
    }
  }

  function dropAccountData() {
    setProfile(null)
    setBindings([])
    setPlatformStatuses({})
    setNewsletter(false)
    setSteamGames([])
    cachedAtRef.current = null
    emitState({ signedIn: false, profile: null })
  }

  function statusOf(platform: AccountPlatform): PlatformStatus | undefined {
    return platformStatuses[platform]
  }

  function bindBlocked(platform: AccountPlatform): boolean {
    return statusOf(platform)?.ready !== true
  }

  function acceptAgreement() {
    rememberConsent('account')
    rememberConsent('paradox')
    acceptedRef.current = true
  }

  async function doSignIn() {
    if (busy || !canSubmit || !loginEmail.trim() || !loginPassword) return
    acceptAgreement()
    setBusy(true)
    try {
      const state = await signIn(loginEmail.trim(), loginPassword, loginRemember)
      setSignedIn(true)
      setRememberedEmail(state.rememberedEmail)
      setLoginEmail((current) => current || state.rememberedEmail || '')
      setLoginPassword('')
      notify(t('account.notice.signedIn'))
      // 缓存由 loadAccountData 整体写入：这里再 persist 一次会读到本次渲染的旧闭包，
      // 把刚拉到的资料覆盖成空
      await loadAccountData(state.rememberedEmail)
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  async function doRegister() {
    if (busy || !canSubmit || !canRegister) return
    acceptAgreement()
    setBusy(true)
    try {
      await registerAccount({
        email: regEmail.trim(),
        password: regPassword,
        country: regCountry.trim().toUpperCase(),
        dateOfBirth: regBirth,
        marketingPermission: regMarketing,
        loyaltyProgram: false,
        partnerAdvertising: false,
      })
      notify(t('account.notice.registered'))
      setLoginEmail(regEmail.trim())
      setRegPassword('')
      setRegConfirm('')
      setTab('signIn')
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  function requestConfirmation(action: 'signOut' | AccountPlatform, button: HTMLButtonElement) {
    confirmTrigger.current = button
    setConfirmation({ action, visible: true })
  }

  function dismissConfirmation() {
    setConfirmation({ ...confirmation, visible: false })
  }

  function confirmAction() {
    if (!confirmation.visible || busy || !open || content !== 'profile') return
    if (confirmation.action === 'signOut') void doSignOut()
    else if (bindings.some((item) => item.platform === confirmation.action && item.linked))
      void doUnbind(confirmation.action)
  }

  async function doSignOut() {
    if (busy) return
    setBusy(true)
    try {
      await signOut()
      await playDialogAction(actionMark.current, 'exit')
      dismissConfirmation()
      setSignedIn(false)
      dropAccountData()
      clearAccountCache()
      notify(t('account.notice.signedOut'))
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  async function doUnbind(platform: AccountPlatform) {
    if (busy) return
    setBusy(true)
    try {
      await unbindPlatform(platform)
      await playDialogAction(actionMark.current, 'unlink')
      dismissConfirmation()
      const next = await getAccountBindings()
      setBindings(next)
      persist({ bindings: next })
      notify(t('account.notice.unbound').replace('{platform}', PLATFORM_LABELS[platform]))
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  async function doBind(platform: AccountPlatform) {
    // 票据尽量由模块在本机平台上下文取（Steam / Epic 已接入）；不可用时按钮本就禁用，
    // 这里再挡一次，避免程序化调用绕过界面
    const status = statusOf(platform)
    if (!status?.ready) {
      notify(
        status?.reason ??
          t('account.notice.platformUnavailable').replace('{platform}', PLATFORM_LABELS[platform]),
        { dismissible: true },
      )
      return
    }
    if (busy) return

    // Epic 走设备码授权：先拿短码弹窗，用户完成授权后由后台自动绑定
    if (platform === 'epic') {
      await beginEpic()
      return
    }

    setBusy(true)
    try {
      const ticket = platform === 'steam' && selectedSteamAppId ? { appId: selectedSteamAppId } : {}
      await bindPlatform(platform, ticket)
      const next = await getAccountBindings()
      setBindings(next)
      persist({ bindings: next })
      notify(t('account.notice.bound').replace('{platform}', PLATFORM_LABELS[platform]))
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  async function beginEpic() {
    setBusy(true)
    try {
      const code = await beginEpicSignIn()
      setEpicCode(code)
      setEpicMessage(null)
      setEpicDialogVisible(true)
      startEpicPolling()
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  function startEpicPolling() {
    stopEpicPolling()
    epicTimerRef.current = setInterval(async () => {
      try {
        const status = await getEpicAuthStatus()
        if (status.state === 'succeeded') {
          stopEpicPolling()
          setEpicDialogVisible(false)
          const next = await getAccountBindings()
          setBindings(next)
          persist({ bindings: next })
          notify(t('account.notice.epicBound'))
        } else if (status.state === 'failed') {
          stopEpicPolling()
          setEpicMessage(status.message ?? t('account.epic.failed'))
        }
      } catch {
        // 轮询偶发失败不打断：下一拍再试
      }
    }, EPIC_POLL_INTERVAL)
  }

  async function toggleNewsletter(value: boolean) {
    if (busy) return
    const previous = newsletter
    // 先切界面再发请求：开关是本地状态，网络失败再退回去
    setNewsletter(value)
    setBusy(true)
    try {
      await setNewsletterStatus(value)
      persist({ newsletter: value })
      notify(
        value
          ? t('account.notice.newsletterSubscribed')
          : t('account.notice.newsletterUnsubscribed'),
      )
    } catch (error) {
      setNewsletter(previous)
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  async function openEula(fromWebsite = false) {
    const loadEula = loadEulaRef.current
    if (!loadEula || isEulaLoading) return
    setEula(platformTerms)
    setEulaVisible(true)
    setReadFailed(false)
    setOpenFailed(false)
    if (platformTerms && !fromWebsite) return
    setEulaLoading(true)
    try {
      const info = await (fromWebsite ? readParadoxAgreement() : loadEula())
      if (loadEulaRef.current !== loadEula) return
      if (fromWebsite) setOriginal(info)
      if (readerRef.current?.closest('.eula-modal')?.contains(document.activeElement)) {
        readerRef.current.scrollTop = 0
        readerRef.current.focus()
      }
      setTermsFailed(false)
      setPlatformTerms(info)
      setEula((current) => (current === platformTerms ? info : current))
    } catch {
      if (loadEulaRef.current !== loadEula) return
      if (fromWebsite) setReadFailed(true)
      if (!platformTerms) setTermsFailed(true)
    } finally {
      if (loadEulaRef.current === loadEula) setEulaLoading(false)
    }
  }

  async function openBrowser() {
    const owner = loadEulaRef.current
    setOpenFailed(false)
    try {
      await openParadoxAgreement()
    } catch {
      if (owner === loadEulaRef.current) setOpenFailed(true)
    }
  }

  const browserLink = (
    <>
      <Btn
        variant="ghost"
        size="sm"
        className="agreement-link browser-link"
        onClick={() => void openBrowser()}
      >
        {t('consent.browser')}
      </Btn>
      {openFailed && (
        <span role="alert" className="note">
          {t('consent.openFailed')}
        </span>
      )}
    </>
  )
  const isPlatformReader = !eula || eula === platformTerms

  const agreement = (
    <>
      <div className="account-agreement">
        <label className="check">
          <Checkbox
            checked={agreed}
            disabled={busy}
            aria-label={t('consent.accountCheck')}
            onChange={(event) => setAgreed(event.target.checked)}
          />
          <span>{t('consent.read')}</span>
        </label>
        <Btn
          variant="ghost"
          size="sm"
          aria-haspopup="dialog"
          className="agreement-link"
          onClick={(event) => {
            agreementButtonRef.current = event.currentTarget
            setEula({ ...agreements[locale], version: null, url: null })
            setEulaVisible(true)
          }}
        >
          {t('consent.link')}
        </Btn>
      </div>
      <div className="account-agreement platform-agreement">
        <label className="check">
          <Checkbox
            checked={platformAgreed}
            disabled={busy || !platformTerms}
            aria-label={t('consent.platformCheck')}
            onChange={(event) => setPlatformAgreed(event.target.checked)}
          />
          <span>{t('consent.read')}</span>
        </label>
        <Btn
          variant="ghost"
          size="sm"
          className="agreement-link"
          aria-haspopup="dialog"
          disabled={busy || isEulaLoading || (!platformTerms && !termsFailed)}
          aria-busy={isEulaLoading || (!platformTerms && !termsFailed)}
          onClick={(event) => {
            agreementButtonRef.current = event.currentTarget
            void openEula()
          }}
        >
          {t('consent.platformLink')}
          {isEulaLoading || (!platformTerms && !termsFailed) ? (
            <Icon name="refresh" size={13} className="icon-spin" />
          ) : termsFailed ? (
            <span>{t('consent.retry')}</span>
          ) : null}
        </Btn>
        {termsFailed && browserLink}
        {termsFailed && (
          <span role="alert" className="note">
            {t('account.legal.empty')}
          </span>
        )}
      </div>
    </>
  )

  const confirmLabel =
    confirmation.action === 'signOut'
      ? t('account.actions.signOut')
      : t('account.bindings.unbind', { platform: PLATFORM_LABELS[confirmation.action] })
  return (
    <div
      className={`drawer-root${open ? ' open' : ''}${eulaVisible || eulaPresence.keeping ? ' reading-agreement' : ''}`}
      inert={!open}
    >
      <div className="drawer-scrim" onClick={onClose} />
      <ModalDialog
        compact
        open={open && content === 'profile' && confirmation.visible}
        title={confirmLabel}
        width={380}
        icon={confirmation.action === 'signOut' ? 'logout' : 'link-off'}
        tone="danger"
        returnFocusRef={confirmTrigger}
        actionMarkRef={actionMark}
        onClose={() => {
          if (!busy) dismissConfirmation()
        }}
        footer={
          <>
            <Btn data-dialog-cancel disabled={busy} onClick={dismissConfirmation}>
              {t('common.cancel')}
            </Btn>
            <Btn variant="danger" disabled={busy || !confirmation.visible} onClick={confirmAction}>
              {confirmLabel}
            </Btn>
          </>
        }
      >
        <p>
          {confirmation.action === 'signOut'
            ? t('account.actions.confirmSignOut')
            : t('account.bindings.confirmUnbind', {
                platform: PLATFORM_LABELS[confirmation.action],
              })}
        </p>
      </ModalDialog>

      <aside
        ref={panelRef}
        inert={eulaVisible}
        id="account-drawer"
        className={content === 'credentials' ? 'drawer credentials' : 'drawer'}
        role="dialog"
        aria-label={t('account.title')}
        tabIndex={-1}
      >
        {content !== 'credentials' && (
          <header className="drawer-head">
            <h2 className="drawer-title">{t('account.title')}</h2>
          </header>
        )}

        {!ready && !unavailable && (
          <div
            ref={contentRef}
            className="account-loading"
            aria-busy="true"
            aria-label={t('common.loading')}
          >
            <SkeletonGroup
              shapes={['title', 'circle', 'line', 'line', 'block']}
              className="account-skeleton"
            />
          </div>
        )}

        {unavailable && (
          <div ref={contentRef} className="notice">
            {t(unavailable)}
          </div>
        )}

        {/* 已登录 */}
        {ready && !unavailable && signedIn && (
          <div ref={contentRef} className="page-body account-profile">
            <div className="profile">
              <Avatar
                email={avatarEmail(profile?.email, rememberedEmail)}
                letter={avatarLetter}
                size={64}
              />
              <div className="profile-text">
                <span className="profile-name">{displayName}</span>
                {profileEmail &&
                  profileEmail.toLowerCase() !== displayName.trim().toLowerCase() && (
                    <span className="profile-mail">{profileEmail}</span>
                  )}
                <span className="profile-provider">
                  {t('account.provider')}
                  {profile?.country && ` · ${profile.country}`}
                </span>
              </div>
              <IconButton
                icon="logout"
                label={t('account.actions.signOut')}
                danger
                disabled={busy}
                onClick={(event) => requestConfirmation('signOut', event.currentTarget)}
              />
            </div>

            <section className="account-section">
              <h3 className="section-label">{t('account.bindings.title')}</h3>
              <div className="rows">
                {bindings.map((item) => (
                  <div key={item.platform} className="row-wrap">
                    <div className="row">
                      <span className="brand-glyph">
                        <Icon name={PLATFORM_GLYPHS[item.platform]} size={21} />
                      </span>
                      <div className="row-body">
                        <div className="row-title">{PLATFORM_LABELS[item.platform]}</div>
                        <div
                          className="row-sub"
                          title={
                            item.linked
                              ? (item.platformUserId ?? undefined)
                              : (statusOf(item.platform)?.reason ?? undefined)
                          }
                        >
                          {item.linked ? (
                            <>
                              <span className="binding-status">{t('account.bindings.linked')}</span>
                              {item.platformUserId && (
                                <span className="binding-id">{item.platformUserId}</span>
                              )}
                            </>
                          ) : (
                            (statusOf(item.platform)?.reason ?? t('account.bindings.unlinked'))
                          )}
                        </div>
                      </div>
                      <IconButton
                        icon={item.linked ? 'link-off' : 'link'}
                        label={t(
                          item.linked ? 'account.bindings.unbind' : 'account.bindings.bind',
                          { platform: PLATFORM_LABELS[item.platform] },
                        )}
                        danger={item.linked}
                        disabled={busy || (!item.linked && bindBlocked(item.platform))}
                        onClick={(event) => {
                          if (item.linked) requestConfirmation(item.platform, event.currentTarget)
                          else void doBind(item.platform)
                        }}
                      />
                    </div>

                    {item.platform === 'steam' && !item.linked && steamGames.length > 0 && (
                      <div className="row-extra">
                        <span className="row-sub">{t('account.bindings.steamGame')}</span>
                        {steamGames.map((game) => (
                          <button
                            key={game.appId}
                            type="button"
                            className={`chip${selectedSteamAppId === game.appId ? ' active' : ''}`}
                            onClick={() => setSelectedSteamAppId(game.appId)}
                          >
                            {game.name}
                            <span className="mono"> {game.appId}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section className="account-section">
              <h3 className="section-label">{t('account.newsletter.title')}</h3>
              <div className="rows">
                <div className="row">
                  <span className="brand-glyph">
                    <Icon name="mail" size={19} />
                  </span>
                  <div className="row-body">
                    <div className="row-title">{t('account.newsletter.label')}</div>
                    <div className="row-sub">
                      {newsletter
                        ? t('account.newsletter.subscribed')
                        : t('account.newsletter.unsubscribed')}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`switch${newsletter ? ' on' : ''}`}
                    role="switch"
                    aria-checked={newsletter}
                    aria-label={t('account.newsletter.label')}
                    disabled={busy}
                    style={busy ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
                    onClick={() => void toggleNewsletter(!newsletter)}
                  />
                </div>
              </div>
            </section>

            <section className="account-section">
              <h3 className="section-label">{t('account.legal.title')}</h3>
              <div className="rows">
                <button
                  type="button"
                  className="row row-button"
                  ref={agreementButtonRef}
                  aria-disabled={isEulaLoading}
                  aria-busy={isEulaLoading}
                  onClick={() => void openEula()}
                >
                  <span className="brand-glyph">
                    <Icon name="shield" size={19} />
                  </span>
                  <span className="row-body">
                    <span className="row-title">{t('account.legal.eula')}</span>
                  </span>
                  {isEulaLoading ? (
                    <Icon name="refresh" size={13} className="icon-spin" />
                  ) : (
                    <Icon name="chevron-right" size={13} />
                  )}
                </button>
              </div>
            </section>
          </div>
        )}

        {/* 未登录 */}
        {ready && !unavailable && !signedIn && (
          <div ref={contentRef} className="page-body narrow">
            <div className="auth-heading">
              <span className="auth-mark" aria-hidden="true" />
              <h2>{tab === 'signIn' ? t('account.welcome') : t('account.createTitle')}</h2>
              {tab === 'signIn' && <p>{t('account.subtitle')}</p>}
            </div>
            {tab === 'signIn' && (
              <form
                ref={formRef}
                className="form"
                autoComplete="off"
                onSubmit={(event) => event.preventDefault()}
              >
                <div className="field">
                  <label className="field-label" htmlFor="login-email">
                    {t('account.fields.email')}
                  </label>
                  {/* 账户凭据由应用自己的「记住登录状态」管理（加密落盘到 session.dat）。
                      浏览器侧自动填充会再记一份明文历史，并弹「保存密码」气泡，
                      因此这里显式关掉：autoComplete=off + 非语义化 name 让 Chromium
                      的字段启发式匹配不到账号/密码槽位。 */}
                  <div className="auth-input">
                    <Icon name="mail" size={18} />
                    <input
                      id="login-email"
                      className="input"
                      value={loginEmail}
                      onChange={(event) => setLoginEmail(event.target.value)}
                      placeholder="you@example.com"
                      autoComplete="off"
                      name="msl-account-id"
                      spellCheck={false}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="login-password">
                    {t('account.fields.password')}
                  </label>
                  <div className="auth-input">
                    <Icon name="lock" size={18} />
                    <input
                      id="login-password"
                      className="input"
                      type={isPasswordVisible ? 'text' : 'password'}
                      value={loginPassword}
                      onChange={(event) => setLoginPassword(event.target.value)}
                      placeholder={t('account.fields.passwordPlaceholder')}
                      autoComplete="off"
                      name="msl-account-secret"
                      spellCheck={false}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void doSignIn()
                      }}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={
                        isPasswordVisible ? t('account.hidePassword') : t('account.showPassword')
                      }
                      onClick={() => setPasswordVisible(!isPasswordVisible)}
                    >
                      <Icon name={isPasswordVisible ? 'eye-off' : 'eye'} size={18} />
                    </button>
                  </div>
                </div>
                <label className="check">
                  <Checkbox
                    checked={loginRemember}
                    onChange={(event) => setLoginRemember(event.target.checked)}
                  />
                  <span>{t('account.fields.remember')}</span>
                </label>
                {agreement}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !canSubmit || loginEmail.trim() === '' || loginPassword === ''}
                  onClick={() => void doSignIn()}
                >
                  {busy && <span className="btn-spinner" aria-hidden="true" />}
                  {t('account.actions.signIn')}
                </button>
              </form>
            )}

            {tab === 'register' && (
              <form
                ref={formRef}
                className="form"
                autoComplete="off"
                onSubmit={(event) => event.preventDefault()}
              >
                <div className="field">
                  <label className="field-label" htmlFor="reg-email">
                    {t('account.fields.email')}
                  </label>
                  {/* 与登录表单同理：注册流程的凭据由应用保管，不让浏览器再存一份 */}
                  <input
                    id="reg-email"
                    className="input"
                    value={regEmail}
                    onChange={(event) => setRegEmail(event.target.value)}
                    placeholder="you@example.com"
                    autoComplete="off"
                    name="msl-register-id"
                    spellCheck={false}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="reg-password">
                    {t('account.fields.password')}
                  </label>
                  <input
                    id="reg-password"
                    className="input"
                    type="password"
                    value={regPassword}
                    onChange={(event) => setRegPassword(event.target.value)}
                    placeholder={t('account.fields.passwordHint')}
                    autoComplete="off"
                    name="msl-register-secret"
                    spellCheck={false}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="reg-confirm">
                    {t('account.fields.confirmPassword')}
                  </label>
                  <input
                    id="reg-confirm"
                    className="input"
                    type="password"
                    value={regConfirm}
                    onChange={(event) => setRegConfirm(event.target.value)}
                    placeholder={t('account.fields.confirmPlaceholder')}
                    aria-invalid={registerError !== '' || undefined}
                    autoComplete="off"
                    name="msl-register-secret-confirm"
                    spellCheck={false}
                  />
                  {registerError && (
                    <span ref={errorRef} role="alert" className="field-error">
                      {registerError}
                    </span>
                  )}
                </div>
                <div className="field-pair">
                  <div className="field">
                    <label className="field-label" htmlFor="reg-country">
                      {t('account.fields.country')}
                    </label>
                    <Select
                      id="reg-country"
                      label={t('account.fields.country')}
                      value={regCountry}
                      options={countryList}
                      onChange={setRegCountry}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="reg-birth">
                      {t('account.fields.dateOfBirth')}
                    </label>
                    <input
                      id="reg-birth"
                      className="input"
                      type="date"
                      value={regBirth}
                      onChange={(event) => setRegBirth(event.target.value)}
                    />
                  </div>
                </div>
                <label className="check">
                  <Checkbox
                    checked={regMarketing}
                    onChange={(event) => setRegMarketing(event.target.checked)}
                  />
                  <span>{t('account.fields.marketing')}</span>
                </label>
                {agreement}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !canSubmit || !canRegister}
                  onClick={() => void doRegister()}
                >
                  {busy && <span className="btn-spinner" aria-hidden="true" />}
                  {t('account.actions.createAccount')}
                </button>
              </form>
            )}
            <div className="auth-switch">
              {tab === 'signIn' ? t('account.newHere') : t('account.existing')}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setTab(tab === 'signIn' ? 'register' : 'signIn')
                  panelRef.current?.scrollTo(0, 0)
                }}
              >
                {tab === 'signIn' ? t('account.registerLink') : t('account.loginLink')}
              </button>
            </div>
          </div>
        )}

        {/* Epic 设备码弹窗：同 EULA，出场播完才卸载 */}
        {(epicDialogVisible || epicPresence.keeping) && (
          <div ref={epicPresence.scrimRef} className="scrim" onClick={() => void closeEpicDialog()}>
            <div
              ref={epicPresence.dialogRef}
              className="dialog epic-modal"
              role="dialog"
              aria-modal="true"
              aria-label={t('account.epic.title')}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="dialog-head">
                <span className="dialog-symbol">
                  <Icon name="device-gamepad-2" size={20} />
                </span>
                <h2>{t('account.epic.title')}</h2>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('common.close')}
                  onClick={() => void closeEpicDialog()}
                >
                  <Icon name="x" size={15} />
                </button>
              </div>
              <div className="dialog-body">
                <p className="note">{t('account.epic.note')}</p>
                <p className="epic-code mono">{epicCode?.userCode}</p>
                <p className="epic-uri mono">{epicCode?.verificationUriComplete}</p>
                {epicMessage ? (
                  <p className="field-error">{epicMessage}</p>
                ) : (
                  <p className="note">
                    {t('account.epic.waiting').replace(
                      '{seconds}',
                      String(epicCode?.expiresIn ?? 0),
                    )}
                  </p>
                )}
                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void openEpicVerificationPage()}
                  >
                    {t('account.epic.reopen')}
                  </button>
                  <span className="spacer" />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void closeEpicDialog()}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </aside>
      {/* EULA 弹窗：keeping 相位期间 DOM 还在，GSAP 播完出场才卸载 */}
      {(eulaVisible || eulaPresence.keeping) && (
        <div
          ref={eulaPresence.scrimRef}
          className="scrim eula-scrim"
          inert={!eulaVisible}
          onClick={() => setEulaVisible(false)}
        >
          <div
            ref={eulaPresence.dialogRef}
            className="dialog eula-modal"
            role="dialog"
            aria-modal="true"
            aria-label={eula?.title || t('consent.platformLink')}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="dialog-head">
              <span className="dialog-symbol">
                <Icon name="file-text" size={20} />
              </span>
              <h2>{eula?.title || t('consent.platformLink')}</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label={t('common.close')}
                onClick={() => setEulaVisible(false)}
              >
                <Icon name="x" size={15} />
              </button>
            </div>
            <div className="dialog-body" tabIndex={0} ref={readerRef}>
              {eula?.version && (
                <p className="note">
                  {t('account.legal.version').replace('{version}', eula.version)}
                </p>
              )}
              {eula && eula === original ? (
                <div className="eula-original">{eula.body}</div>
              ) : eula?.body ? (
                <EulaDocument text={eula.body} />
              ) : (
                <p className="note" role={readFailed ? 'alert' : 'status'}>
                  {t(
                    readFailed
                      ? 'consent.readFailed'
                      : isEulaLoading
                        ? 'consent.loadingTerms'
                        : 'account.legal.empty',
                  )}
                </p>
              )}
            </div>
            {isPlatformReader && (
              <div className="agreement-actions">
                {readFailed && eula && (
                  <span role="alert" className="note">
                    {t('consent.readFailed')}
                  </span>
                )}
                {browserLink}
                {!eula && (
                  <Btn size="sm" disabled={isEulaLoading} onClick={() => void openEula()}>
                    {t('consent.retry')}
                  </Btn>
                )}
                {!original && (
                  <Btn
                    size="sm"
                    variant="primary"
                    disabled={isEulaLoading}
                    onClick={() => void openEula(true)}
                  >
                    {isEulaLoading && <Icon name="refresh" size={13} className="icon-spin" />}
                    {t('consent.original')}
                  </Btn>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
