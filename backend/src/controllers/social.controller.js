import * as Social from '../services/social-settings.service.js'

/** Público: lo usan el footer y la página de contacto. */
export const getPublicLinks = async (req, res, next) => {
  try {
    res.set('Cache-Control', 'public, max-age=60')
    res.json(await Social.getSocialLinks())
  } catch (err) {
    next(err)
  }
}

export const getLinks = async (req, res, next) => {
  try {
    res.json(await Social.getSocialLinks())
  } catch (err) {
    next(err)
  }
}

export const updateLinks = async (req, res, next) => {
  try {
    const links = await Social.updateSocialLinks(req.body, req.user.id)
    req.log?.info({ reqId: req.id, userId: req.user.id, networks: Object.keys(req.body) }, 'social.links_updated')
    res.json(links)
  } catch (err) {
    next(err)
  }
}
