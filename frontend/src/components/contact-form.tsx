'use client'

import React, { useRef, useState } from 'react'
import { buildBackendApiUrl } from '@/lib/backend-api'
import { createTimeoutSignal } from '@/lib/fetch-with-timeout'
import { shrinkPhoto } from '@/lib/shrink-photo'
import { useSiteContent } from '@/components/content/site-content-context'
import { CONTACT_COPY_DEFAULTS, visitorCopy } from '@/components/content/visitor-copy'

type ContactCopyText = (key: keyof typeof CONTACT_COPY_DEFAULTS, values?: Record<string, string | number>) => string

interface ValidationErrors {
  name?: string
  email?: string
  message?: string
  image?: string
}

type TextFieldName = 'name' | 'email' | 'message'

const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif']
const IMAGE_ACCEPT = '.jpg,.jpeg,.png,.gif,' + ALLOWED_IMAGE_TYPES.join(',')
const FIELD_ORDER: Array<keyof ValidationErrors> = ['name', 'email', 'message', 'image']

async function getResponseErrorMessage(response: Response, phoneDisplay: string, text: ContactCopyText): Promise<string> {
  try {
    const body: unknown = await response.json()

    if (body && typeof body === 'object' && 'message' in body) {
      const message = body.message

      if (Array.isArray(message)) {
        const messages = message.filter((item): item is string => typeof item === 'string')
        if (messages.length > 0) return messages.join(' ')
      }

      if (typeof message === 'string' && message.trim()) return message
    }
  } catch {
    // The server may return an empty or non-JSON error response.
  }

  return text('responseError', { status: response.status, phone: phoneDisplay })
}

function getSubmissionErrorMessage(error: unknown, phoneDisplay: string, text: ContactCopyText): string {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') {
      return text('timeoutError')
    }

    // fetch reports network failures as a TypeError whose text differs by browser.
    if (error.message && !(error instanceof TypeError)) return error.message
  }

  return text('connectionError', { phone: phoneDisplay })
}

function ContactInput({ name, label, error, ...inputProps }: {
  name: TextFieldName
  label: string
  error: string | undefined
} & React.ComponentProps<'input'>) {
  return (
    <div>
      <label htmlFor={name} className="block text-sm font-medium text-neutral-200 mb-2">{label}</label>
      <input
        {...inputProps}
        id={name}
        name={name}
        className={`w-full rounded-lg border bg-black px-4 py-3 text-white placeholder:text-neutral-600 transition-colors focus:border-red-500 focus:outline-none focus-visible:outline-none ${
          error ? 'border-red-500' : 'border-white/15 hover:border-white/25'
        }`}
        required
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby={error ? `${name}-error` : undefined}
      />
      {error && (
        <p id={`${name}-error`} className="mt-2 text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}

export function ContactForm({ copy }: { copy?: Record<string, unknown> }) {
  const text: ContactCopyText = (key, values) => visitorCopy(copy, CONTACT_COPY_DEFAULTS, key, values)
  const { phoneDisplay } = useSiteContent().business
  const [form, setForm] = useState({ name: '', email: '', message: '' })
  const [image, setImage] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [validationErrors, setValidationErrors] = useState<ValidationErrors>({})
  const [touched, setTouched] = useState<{[key: string]: boolean}>({})
  const formRef = useRef<HTMLFormElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const submittingRef = useRef(false)
  const wokenRef = useRef(false)

  // The backend can take seconds to start, so wake it while the visitor types.
  const wakeBackend = () => {
    if (wokenRef.current) return
    wokenRef.current = true
    fetch(buildBackendApiUrl('/health'), { cache: 'no-store', signal: createTimeoutSignal() }).catch(() => undefined)
  }

  const validateEmail = (email: string): boolean => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    return emailRegex.test(email)
  }

  const validateField = (name: TextFieldName, value: string): string | undefined => {
    switch (name) {
      case 'name':
        return value.trim() ? undefined : text('nameRequired')
      case 'email':
        if (!value.trim()) return text('emailRequired')
        return validateEmail(value) ? undefined : text('emailInvalid')
      case 'message':
        return value.trim() ? undefined : text('messageRequired')
    }
  }

  const validateImage = (file: File | null): string | undefined => {
    if (!file) return undefined
    if (file.size > MAX_IMAGE_SIZE_BYTES) return text('imageTooLarge')
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) return text('imageTypeInvalid')
    return undefined
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target
    setForm(prev => ({ ...prev, [name]: value }))
    
    // Real-time validation
    if (touched[name]) {
      const error = validateField(name as TextFieldName, value)
      setValidationErrors(prev => ({ ...prev, [name]: error }))
    }
  }

  const handleBlur = (fieldName: TextFieldName) => {
    setTouched(prev => ({ ...prev, [fieldName]: true }))
    const error = validateField(fieldName, form[fieldName])
    setValidationErrors(prev => ({ ...prev, [fieldName]: error }))
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0]
      setImage(file)
      
      // Validate file immediately
      const error = validateImage(file)
      setValidationErrors(prev => ({ ...prev, image: error }))
      setTouched(prev => ({ ...prev, image: true }))
    } else {
      setImage(null)
      setValidationErrors(prev => ({ ...prev, image: undefined }))
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (submittingRef.current || loading) return
    submittingRef.current = true

    const trimmedForm = {
      name: form.name.trim(),
      email: form.email.trim(),
      message: form.message.trim(),
    }
    setForm(trimmedForm)
    setError(null)
    setSuccess(false)
    
    // Validate all fields
    const errors: ValidationErrors = {
      name: validateField('name', trimmedForm.name),
      email: validateField('email', trimmedForm.email),
      message: validateField('message', trimmedForm.message),
      image: validateImage(image),
    }
    
    setValidationErrors(errors)
    setTouched({ name: true, email: true, message: true, image: true })
    
    // Check if there are any errors
    if (Object.values(errors).some(error => error !== undefined)) {
      setError(text('validationMessage'))
      const firstInvalidField = FIELD_ORDER.find(field => errors[field] !== undefined)
      if (firstInvalidField) {
        formRef.current
          ?.querySelector<HTMLElement>(`[name="${firstInvalidField}"]`)
          ?.focus()
      }
      submittingRef.current = false
      return
    }
    
    setLoading(true)
    
    try {
      const formData = new FormData()
      formData.append('name', trimmedForm.name)
      formData.append('email', trimmedForm.email)
      formData.append('message', trimmedForm.message)
      if (image) formData.append('image', await shrinkPhoto(image))
      const res = await fetch(buildBackendApiUrl('/contact'), {
        method: 'POST',
        body: formData,
        // File uploads need headroom for slow connections.
        signal: createTimeoutSignal(30_000),
      })
      if (!res.ok) throw new Error(await getResponseErrorMessage(res, phoneDisplay, text))
      setSuccess(true)
      setForm({ name: '', email: '', message: '' })
      setImage(null)
      setValidationErrors({})
      setTouched({})
      
      if (fileInputRef.current) fileInputRef.current.value = ''
    } catch (err: unknown) {
      setError(getSubmissionErrorMessage(err, phoneDisplay, text))
    } finally {
      setLoading(false)
      submittingRef.current = false
    }
  }

  return (
    <div>
      {success && (
        <div className="mb-6 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-emerald-100" role="status">
          {text('successMessage')}
        </div>
      )}
      <form
        ref={formRef}
        onFocusCapture={wakeBackend}
        className="space-y-6"
        onSubmit={handleSubmit}
        encType="multipart/form-data"
        noValidate
        aria-busy={loading}
      >
        <div className="grid gap-6 sm:grid-cols-2">
          <ContactInput
            type="text"
            name="name"
            label={text('nameLabel')}
            error={touched.name ? validationErrors.name : undefined}
            value={form.name}
            onChange={handleChange}
            onBlur={() => handleBlur('name')}
            autoComplete="name"
          />
          <ContactInput
            type="email"
            name="email"
            label={text('emailLabel')}
            error={touched.email ? validationErrors.email : undefined}
            value={form.email}
            onChange={handleChange}
            onBlur={() => handleBlur('email')}
            autoComplete="email"
            inputMode="email"
          />
        </div>
        <div>
          <label htmlFor="message" className="block text-sm font-medium text-neutral-200 mb-2">{text('messageLabel')}</label>
          <textarea
            id="message"
            name="message"
            rows={5}
            value={form.message}
            onChange={handleChange}
            onBlur={() => handleBlur('message')}
            className={`w-full rounded-lg border bg-black px-4 py-3 text-white placeholder:text-neutral-600 transition-colors focus:border-red-500 focus:outline-none focus-visible:outline-none ${
              validationErrors.message && touched.message ? 'border-red-500' : 'border-white/15 hover:border-white/25'
            }`}
            placeholder={text('messagePlaceholder')}
            required
            aria-invalid={validationErrors.message && touched.message ? 'true' : 'false'}
            aria-describedby={validationErrors.message && touched.message ? 'message-error' : undefined}
          />
          {validationErrors.message && touched.message && (
            <p id="message-error" className="mt-2 text-sm text-red-400">
              {validationErrors.message}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="image" className="block text-sm font-medium text-neutral-200 mb-2">
            {text('photoLabel')} <span className="font-normal text-neutral-500">{text('optionalLabel')}</span>
          </label>
          <input
            type="file"
            id="image"
            name="image"
            ref={fileInputRef}
            accept={IMAGE_ACCEPT}
            onChange={handleFileChange}
            className={`block w-full cursor-pointer rounded-lg border border-dashed bg-black px-3 py-3 text-sm text-neutral-400 file:mr-4 file:cursor-pointer file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-white/15 ${
              validationErrors.image && touched.image ? 'border-red-500' : 'border-white/15'
            }`}
            aria-invalid={validationErrors.image && touched.image ? 'true' : 'false'}
            aria-describedby={validationErrors.image && touched.image ? 'image-error' : 'image-hint'}
          />
          {validationErrors.image && touched.image ? (
            <p id="image-error" className="mt-2 text-sm text-red-400">
              {validationErrors.image}
            </p>
          ) : (
            <p id="image-hint" className="mt-2 text-sm text-neutral-500">
              {text('photoHint')}
            </p>
          )}
        </div>
        {error && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-4 text-red-100" role="alert">
            {error}
          </div>
        )}
        <button
          type="submit"
          className="btn-primary inline-flex min-h-12 w-full items-center justify-center px-6 sm:w-auto"
          disabled={loading}
        >
          {loading ? text('sendingLabel') : text('submitLabel')}
        </button>
      </form>
    </div>
  )
}
