const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');


router.get('/', authMiddleware, adminMiddleware, userController.getAllUsers)
router.get('/me', authMiddleware, userController.getMyProfile)
router.patch('/me', authMiddleware, userController.updateMyProfile)
router.patch('/me/password', authMiddleware, userController.changeMyPassword)
router.post('/me/qr', authMiddleware, userController.regenerateQr)

// Rutas con :id siempre después de /me (si no, "me" se leería como un id)
// Los ids son UUID: cualquier otra cosa se rechaza aquí (antes llegaba a la BD y daba error 500)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const validId = (req, res, next) =>
  UUID_RE.test(req.params.id)
    ? next()
    : res.status(400).json({ success: false, message: 'Identificador no válido' })

router.get('/:id', authMiddleware, adminMiddleware, validId, userController.getUserById)
router.patch('/:id', authMiddleware, adminMiddleware, validId, userController.updateUserByAdmin)
router.patch('/:id/status', authMiddleware, adminMiddleware, validId, userController.setUserStatus)
router.delete('/:id', authMiddleware, adminMiddleware, validId, userController.deleteUser)

module.exports = router
