import multer from 'multer';

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp'];

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },        // 8 MB
  fileFilter: (req, file, cb) => {
    if (!ALLOWED.includes(file.mimetype)) {
      const err = new Error('Only JPG, PNG or WEBP images are allowed');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});