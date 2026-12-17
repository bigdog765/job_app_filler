import React, { useEffect, useState } from 'react'
import { Box, FormControlLabel, Switch, Typography } from '@mui/material'

export function AiStatus() {
  const [status, setStatus] = useState({ enabled: true, ready: false, message: 'Checking AI service…', model: '' })
  const refresh = () => chrome.runtime.sendMessage({ type: 'GET_AI_STATUS' }).then(s => {
    if (s) setStatus(s)
  }).catch(() => setStatus(s => ({ ...s, ready: false, message: 'Reload the extension to start the AI background worker.' })))
  useEffect(() => { void refresh(); const timer = setInterval(refresh, 5000); return () => clearInterval(timer) }, [])
  return <Box sx={{ my: 2 }}>
    <FormControlLabel label="AI fallback for unmatched questions" control={<Switch checked={status.enabled} onChange={async (_, enabled) => {
      await chrome.runtime.sendMessage({ type: 'SET_AI_ENABLED', enabled }); await refresh()
    }} />} />
    <Typography variant="body2">{status.ready ? `Ready · ${status.model}. ${status.message}` : status.message}</Typography>
    <Typography variant="caption">AI can choose options or draft text when no saved answer fits. Review guesses before submitting. Question labels and options go to OpenAI. Saved values stay local. API usage is billed separately.</Typography>
  </Box>
}
