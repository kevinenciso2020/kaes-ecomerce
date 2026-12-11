import * as Staff from '../services/staff.service.js'

export const list = async (req, res, next) => {
  try {
    res.json(await Staff.listStaff(req.query.role))
  } catch (err) {
    next(err)
  }
}

export const get = async (req, res, next) => {
  try {
    res.json(await Staff.getStaffMember(req.params.id))
  } catch (err) {
    next(err)
  }
}

export const invite = async (req, res, next) => {
  try {
    res.status(201).json(await Staff.inviteStaff(req.body, req.user))
  } catch (err) {
    next(err)
  }
}

export const update = async (req, res, next) => {
  try {
    res.json(await Staff.updateStaff(req.params.id, req.body))
  } catch (err) {
    next(err)
  }
}

export const setPermission = async (req, res, next) => {
  try {
    res.json(await Staff.setPermission(req.params.id, req.params.permission, req.body, req.user.id))
  } catch (err) {
    next(err)
  }
}

export const resendInvitation = async (req, res, next) => {
  try {
    res.json(await Staff.resendInvitation(req.params.id))
  } catch (err) {
    next(err)
  }
}
